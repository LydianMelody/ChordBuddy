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

// ---------------- the Repeats and Slice tools ----------------
function mounted(f){
  installDom();const root=new Node(),commits=[],seeks=[];
  const view=mountChartPage(root,{onSeek:t=>{seeks.push(t);return Promise.resolve();},onCommit:async(c,l)=>{commits.push({candidate:c,label:l});},onError:e=>{throw e;}});
  view.update({...f,documentId:'d',revision:0,songId:'s',transport:{seconds:0,ready:true}});
  return {root,view,commits,seeks};
}
const tick=()=>new Promise(r=>setImmediate(r));

test('Repeats tool: bars that play the same chords again are tinted, and a click writes them as a repeat', async () => {
  setAutoFold(false);
  const f=fixture(),m=mounted(f);
  assert.equal(byClass(m.root,'rep-band').length,0,'nothing is tinted with the Play tool');
  m.view.setTool('repeats');
  const tinted=byClass(m.root,'rep-band');
  assert.equal(tinted.length,16,'the 16 bars that play the same 4 bars again');
  assert.equal(byClass(m.root,'rep-label')[0].textContent,'4 bars ×4');
  assert.equal(tinted[0].dataset.tipTitle,'Write as a repeat');
  tinted[5].onclick({});
  const choices=byClass(m.root,'fix-choice').map(b=>b.textContent);
  assert.deepEqual(choices,['Write as 4 bars ×4','Write as 8 bars ×2']);
  assert.match(m.root.textContent,/play the same chords 4 times/);
  const first=byClass(m.root,'rep-band')[0];
  assert.equal(byClass(first,'fix-choice').length,2,'the buttons sit right above the first tinted bar, where its label was');
  assert.equal(byClass(first,'rep-label').length,0,'the label became the buttons');
  byClass(m.root,'fix-choice')[0].onclick();await tick();
  assert.equal(m.commits.at(-1).label,'Write as a repeat');
  const after=buildCompactChart(m.commits.at(-1).candidate,f.music);
  assert.deepEqual(shape(after)[0],[4,4],'written once with ×4');
});

test('Slice tool: a click between two letters cuts the word there, the dot joins it again, and neither plays', async () => {
  setAutoFold(false);
  const f=fixture();f.content.sections[0].lyrics='Believe me';
  f.content.layout={bars_per_line:4,breaks:[],bar_overrides:[],lines:[{section_id:f.content.sections[0].id,line:0,start_measure:'m0',end_measure:'m1',words:[]}]};
  const m=mounted(f);m.view.setTool('slice');assert.match(m.root.dataset.acts,/slice/);
  const word=byClass(m.root,'w').find(w=>w.textContent.startsWith('Believe'));assert.ok(word);
  assert.equal(word.dataset.tipTitle,'Slice the word');
  // letters 10 px apart: the place between "Be" and "lieve" is at x=20
  word.firstChild={nodeType:3};globalThis.document.createRange=()=>({setStart(n,u){this.u=u;},setEnd(){},getBoundingClientRect(){return {left:this.u*10};}});
  word.onclick({clientX:21,stopPropagation(){}});await tick();
  assert.equal(m.seeks.length,0,'slicing never plays');
  const cut=m.commits.at(-1);assert.equal(cut.label,'Slice a word');
  assert.match(cut.candidate.sections[0].lyrics,/^Be\S+lieve me$/);assert.notEqual(cut.candidate.sections[0].lyrics,'Believe me');
  const again=mounted({...f,content:cut.candidate});again.view.setTool('slice');
  const mark=byClass(again.root,'split-mark')[0];assert.ok(mark);
  mark.onclick({stopPropagation(){}});await tick();
  assert.equal(again.commits.at(-1).label,'Join a sliced word');assert.equal(again.commits.at(-1).candidate.sections[0].lyrics,'Believe me');
});
