# Musical layout rules

These are the rules the chord chart and the lead sheet follow. Any change to the chart, the lead sheet or playback should keep them true; the tests in `tests/` check most of them.

## Bars and sections

- Bars come from the beats and downbeats the model found in the recording, so tempo changes and short or long bars are kept. You can correct a bar line or the song's timing yourself; Chord Buddy does not invent bars where the recording gives it no rhythm.
- Section blocks (Intro, Verse, Chorus…) show the song's real sections, with their names. A repeated chord progression inside a section is not a new section.
- Sections that genuinely happen more than once, like two Choruses, stay as separate sections.

## Repeats

- Every bar is written out unless you choose otherwise. Nothing becomes a repeat by itself: the **Repeats** tool (X) tints the bars that play the same chords again, and a repeat is written only when you pick one.
- Only bars that repeat exactly can be written as a repeat, and only a progression of at least two chords. A pass whose last bar differs is written out; there are no changed endings or volta brackets.
- Repeats are written inline, right after the last repeated chord: `G C D C (×2)`. They never appear in section headers, section blocks or the timeline.
- While the music plays, the highlight and the playhead follow the actual pass through every repeat, including passes with uneven timing.
- Editing a chord inside a repeat edits the chord you clicked; the place you are editing does not move with playback.

## Silence

- Silence before the first chord and after the last one is hidden.
- A break in the middle of the song (the model's "N", no chord) is shown as an empty space in the bar. Written rests and pickups before the first full bar are kept.
- Hiding is only a matter of display: no chord data or history is deleted to hide it.

## Lyrics

- The chart and the lead sheet share the same lyrics.
- Words are timed to the beat, and timing never changes the order of the words.
- **Line by line** shows each line of bars with its words underneath as typed text; **True timing** puts every word under the chord it is sung on. Inside a repeat, each time through has its own line of words.
- Changing the text of a lyric line keeps the timing work already done on it.

## Playback

- There is one clock and one scrubber for the chart, the lead sheet, the piano roll and the stems.
- Panning and zooming never move the playback position. Seeking keeps playing if the music was playing, and stays paused if it was paused.
