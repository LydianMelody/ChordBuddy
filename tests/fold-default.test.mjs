// Nothing folds by itself unless Settings > Fold repeats automatically is on: every bar is written out, so every row of the chart has
// its own line to type lyrics on, and a stretch folds only when you fold it with Fold a repeat.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Node,all,installDom} from './compact-dom.mjs';
import {buildCompactChart,setAutoFold,compactRangeChoices,applyCompactRange} from '../chordbuddy/web/compact-chart.js';
import {mountChartPage} from '../chordbuddy/web/chart-page.js';

const fixture=()=>JSON.parse(readFileSync(new URL('./fixtures/compact-chart.json',import.meta.url)));
const has=(n,c)=>String(n.className||'').split(' ').includes(c);
const byClass=(root,c)=>all(root).filter(n=>has(n,c));
const shape=view=>view.groups.filter(g=>!g.continuation).map(g=>[g.bars.length,g.passes.length]);

test('by default a progression that repeats exactly is written out, four bars to a row', () => {
  const {content,music}=fixture();
  setAutoFold(true);const auto=buildCompactChart(content,music);
  assert.ok(shape(auto).some(([,n])=>n>1),'the fixture does repeat (it folds when automatic folding is on)');
  setAutoFold(false);const view=buildCompactChart(content,music);
  assert.ok(view.groups.every(g=>g.passes.length===1&&!g.folded),'nothing is folded');
  assert.ok(shape(view).every(([bars])=>bars<=4),'rows of up to four bars: '+JSON.stringify(shape(view)));
  assert.equal(view.occurrences.length,auto.occurrences.length,'every chord is still there');
});

test('a stretch folded by hand with Fold a repeat stays folded', () => {
  const {content,music}=fixture();
  setAutoFold(true);const ids=buildCompactChart(content,music).groups[0].passes.flatMap(p=>p.measureIds);
  setAutoFold(false);const view=buildCompactChart(content,music);
  const choices=compactRangeChoices(content,music,ids[0],ids.at(-1)),four=choices.choices.find(c=>c.unit===4);
  assert.ok(four,'4 bars ×'+ids.length/4+' is offered');
  const after=buildCompactChart(applyCompactRange(content,music,view,ids[0],ids.at(-1),four),music);
  assert.deepEqual(shape(after)[0],[4,ids.length/4]);
});

test('Edit: every row without words has its own line to type them on', () => {
  setAutoFold(false);
  const f=fixture();for(const s of f.content.sections)s.lyrics='';
  installDom();const root=new Node();
  const view=mountChartPage(root,{onSeek:()=>Promise.resolve(),onCommit:async()=>{},onError:()=>{}});
  view.update({...f,documentId:'d',revision:0,songId:'s',transport:{seconds:0,ready:true}});view.setTool('edit');
  const rows=byClass(root,'row').filter(r=>byClass(r,'bar').length);
  assert.ok(rows.length>1);
  for(const r of rows){
    const add=byClass(r,'lane-add');
    assert.equal(add.length,1,'one line per row');
    assert.doesNotMatch(add[0].textContent,/pass/,'no passes to choose from');
  }
});
