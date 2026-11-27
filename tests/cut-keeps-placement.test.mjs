// Cutting a word into syllables (or any change to a line's text) keeps the bars the line was placed on, even when none of its words
// is pinned; and a line that is not placed yet is offered under the row after the line before it, not on top of that line.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {planPageEdit} from '../chordbuddy/web/chart-edits.js';
import {buildChartModel} from '../chordbuddy/web/chart-model.js';
import {layoutLine} from '../chordbuddy/web/word-layout.js';

// One Verse of 8 bars (two rows of four): "one two" placed on bars 1-2, "Believe when I say" on bars 5-6.
function chart(second){
  const f=JSON.parse(readFileSync(new URL('./fixtures/compact-chart.json',import.meta.url)));
  f.content.sections=[{id:'v',name:'Verse',start:0,end:16,lyrics:'one two\nBelieve when I say'},{id:'c',name:'Chorus',start:16,end:32,lyrics:''}];
  for(const c of f.content.chords)c.section_id=c.start<16?'v':'c';
  const lines=[{section_id:'v',line:0,start_measure:'m0',end_measure:'m1',words:[{offset:0,measure_id:'m0',beat:0}]}];
  if(second)lines.push(second);
  f.content.layout={bars_per_line:4,breaks:[],bar_overrides:[],lines};
  return f;
}

test('cutting an unpinned word keeps the line on its bars, with every word timed there', () => {
  const f=chart({section_id:'v',line:1,start_measure:'m4',end_measure:'m5',words:[]});
  const before=layoutLine(f.content,f.music.measures,'v',1);
  assert.ok(before.placed);
  const {candidate}=planPageEdit.cutWord({content:f.content,sectionId:'v',line:1,offset:2});   // Be|lieve
  const line=candidate.layout.lines.find(p=>p.section_id==='v'&&p.line===1);
  assert.ok(line,'the line is still placed');
  assert.deepEqual([line.start_measure,line.end_measure],['m4','m5']);
  const after=layoutLine(candidate,f.music.measures,'v',1);
  assert.ok(after.placed);
  assert.equal(after.tokens.length,before.tokens.length+1,'"Be" and "lieve" are two parts now');
  assert.ok(after.tokens.every(t=>t.seconds>=8&&t.seconds<14),'still sung in bars 5-6 (8 to 14 s)');
});

test('a line not placed yet is offered under the row after the line before it', () => {
  const f=chart(null),model=buildChartModel(f.content,f.music);
  const rows=model.sections.find(s=>s.id==='v').groups;
  const home=rows.find(g=>g.lanes.some(l=>l.flow&&l.line===1));
  assert.ok(home,'the unplaced line is offered somewhere');
  assert.ok(home.start>=8,'under the second row (bars 5-8), not the first: starts at '+home.start);
});
