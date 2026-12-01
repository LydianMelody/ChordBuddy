"""When a recording first makes a sound, so the chart can tell silence before the music from a bar of music.

The model always writes an opening downbeat, with a chord, at 0.00 s. When the recording begins with a moment of silence, that
becomes a short bar with a chord over nothing (Wonderland: one beat of C#m over the first 0.33 s). The chart's own rule hides
silence by its "no chord" placeholders, so it needs to know where the sound really starts to hide a bar the model gave a chord.
A recording can also open with a moment of quiet hiss instead of silence (Miraculum); that hiss counts as silence too, see _start_after_hiss.

Read-only: it reads the analysis' prepared copy of the recording (44.1 kHz stereo float WAV) and changes nothing.
"""
import math
from functools import lru_cache
from pathlib import Path

from .separation_audio import index_wav, read_frames, SAMPLE_RATE

WINDOW = SAMPLE_RATE // 100      # 10 ms
THRESHOLD_DB = -60.0             # quieter than this is silence (an MP3's encoder noise sits far below it)
LIMIT = 30.0                     # only the opening is searched; a song silent for longer is left alone


def sound_start(path):
    """Seconds into the recording at `path` where it first rises above silence, or None when that cannot be told."""
    try:
        stat = Path(path).stat()
    except OSError:
        return None
    return _sound_start(str(path), stat.st_size, stat.st_mtime_ns)


HISS_DB = (-60.0, -40.0)         # an opening this quiet, but above silence, may be a recording's hiss before the music
HISS_WINDOWS = 5                 # the opening hiss is measured over the first 50 ms
HISS_RISE_DB = 12.0              # the music starts where the sound rises this far above that hiss...
HISS_NEAR_DB = 3.0               # ...straight out of it: one of the 3 windows (30 ms) before is still within this of the hiss
JUMP_WINDOWS = 3
HISS_LIMIT = 1.0                # ...within the first second. A song that only grows out of a quiet opening keeps its start at 0.


def _level_db(window):
    power = sum(x * x for x in window) / max(1, len(window))
    return 10 * math.log10(power) if power > 0 else -math.inf


def _start_after_hiss(path, info):
    """Some recordings open with a moment of quiet hiss, not digital silence (Miraculum: about -45 dB for 0.22 s, then the music at
    about -20 dB). The model's opening downbeat at 0.00 s then becomes a short bar over the hiss. Returns where the sound jumps clearly
    above that hiss, or None when the opening is not hiss followed by a jump."""
    frames = min(info['frames'], int(HISS_LIMIT * SAMPLE_RATE))
    values = read_frames(path, info, 0, frames)
    if not all(math.isfinite(x) for x in values):
        return None
    levels = [_level_db(values[at * 2:(at + WINDOW) * 2]) for at in range(0, len(values) // 2 - WINDOW + 1, WINDOW)]
    if len(levels) <= HISS_WINDOWS:
        return None
    hiss = max(levels[:HISS_WINDOWS])
    if not HISS_DB[0] < hiss < HISS_DB[1]:
        return None
    for index, level in enumerate(levels):
        if level > hiss + HISS_RISE_DB:
            # a sudden jump out of the hiss (within 30 ms), not a slow build that happens to get loud
            if any(before <= hiss + HISS_NEAR_DB for before in levels[max(0, index - JUMP_WINDOWS):index]):
                return round(index * WINDOW / SAMPLE_RATE, 3)
            return None
    return None


@lru_cache(maxsize=64)
def _sound_start(path, size, mtime):
    try:
        info = index_wav(path)
    except (OSError, ValueError):
        return None
    try:
        after_hiss = _start_after_hiss(path, info)
    except (OSError, ValueError):
        after_hiss = None
    if after_hiss is not None:
        return after_hiss
    floor = (10 ** (THRESHOLD_DB / 20)) ** 2 * WINDOW * 2
    frames = min(info['frames'], int(LIMIT * SAMPLE_RATE))
    try:
        for block in range(0, frames, SAMPLE_RATE):
            values = read_frames(path, info, block, min(SAMPLE_RATE, frames - block))
            for at in range(0, len(values) // 2 - WINDOW + 1, WINDOW):
                window = values[at * 2:(at + WINDOW) * 2]
                if sum(x * x for x in window) > floor:
                    return round((block + at) / SAMPLE_RATE, 3) if all(math.isfinite(x) for x in window) else None
    except (OSError, ValueError):
        return None
    return None


def song_sound_start(song_folder):
    """The sound start of a song's newest prepared recording (every analysis of one source prepares the same copy)."""
    try:
        recordings = sorted(Path(song_folder).glob('analysis/*/original.wav'), key=lambda p: p.stat().st_mtime_ns, reverse=True)
    except OSError:
        return None
    for path in recordings:
        value = sound_start(path)
        if value is not None:
            return value
    return None


END_LIMIT = 60.0                 # only the last minute is searched; a song that is quiet for longer than that is left alone


def sound_end(path):
    """Seconds into the recording at `path` where it last falls to silence (a fade-out or ring-out ends here), or None when that cannot be
    told. The model keeps its beat grid and its last chord going to the very end of the file; this is where the sound really stops."""
    try:
        stat = Path(path).stat()
    except OSError:
        return None
    return _sound_end(str(path), stat.st_size, stat.st_mtime_ns)


@lru_cache(maxsize=64)
def _sound_end(path, size, mtime):
    try:
        info = index_wav(path)
    except (OSError, ValueError):
        return None
    floor = (10 ** (THRESHOLD_DB / 20)) ** 2 * WINDOW * 2
    total = info['frames']
    stop = max(0, total - int(END_LIMIT * SAMPLE_RATE))
    try:
        block_end = total
        while block_end > stop:
            block_start = max(stop, block_end - SAMPLE_RATE)
            values = read_frames(path, info, block_start, block_end - block_start)
            for at in range((len(values) // 2 - WINDOW) // 1, -1, -WINDOW):
                window = values[at * 2:(at + WINDOW) * 2]
                if len(window) < WINDOW * 2:
                    continue
                if sum(x * x for x in window) > floor:
                    return round((block_start + at + WINDOW) / SAMPLE_RATE, 3) if all(math.isfinite(x) for x in window) else None
            block_end = block_start
    except (OSError, ValueError):
        return None
    return None


def song_sound_end(song_folder):
    """The sound end of a song's newest prepared recording."""
    try:
        recordings = sorted(Path(song_folder).glob('analysis/*/original.wav'), key=lambda p: p.stat().st_mtime_ns, reverse=True)
    except OSError:
        return None
    for path in recordings:
        value = sound_end(path)
        if value is not None:
            return value
    return None
