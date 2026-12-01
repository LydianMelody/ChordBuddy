// The chart page. Its tools sit in the rail beside it, as the lead sheet's and the MIDI view's do (tool-rail.js):
//   Play (V)    a click plays from there: any chord, word, bar number or section name.
//   Edit (E)    a click edits what is written. The chords of a row (type them like words), its lyrics, a section name; the strip above a
//               line to start a new section at that bar, the strip above a section to join it to the one before; a barline to join two
//               bars, a beat to split a bar there.
//   Timing (T)  the same chart drawn true to time. Drag a word or a chord to another beat, click a pin to let a word go. A click still plays.
//   Slice (S)   a click between two letters of a word cuts it there, so each piece can be timed on its own note; the small dot a cut
//               leaves joins the pieces again.
//   Repeats (X) the bars that play the same chords again are tinted; a click writes them once with repeat signs and a count (×2).
//               Bars written as a repeat are tinted darker: a click groups them another way or writes them out. The first and last bar
//               number clicked choose the bars by hand. Nothing is written as a repeat unless it is chosen here.
//   Cue (Q)     a click on a chord writes a short note above it for that moment ("pick scratch"), in its own lane; the chord is left alone
//               (chart-cues.js). A click on a cue retypes it.
// Esc puts the tool down (back to Play). The keys help on top of any tool: Ctrl swaps Play and Edit while it is held, and holding Shift
// shows Timing until it is let go.
// Every place that does something shows its own cursor and, after a moment's rest, a tooltip that says what it does.
// Playback decides which repeat pass is highlighted; the page itself never rearranges while it plays.
import {buildChartModel,playbackTarget,sourceMeasureFor} from './chart-model.js';
import {chartPresentation} from './chart-presentation.js';
import {isNoChordLabel} from './chart-layout.js';
import {currentWordIndex} from './word-layout.js';
import {joinsNext,shownPiece,SPLIT} from './lyric-chunks.js';
import {planChartChordEdit,planSectionEdit} from './practice-edit.js';
import {chartSlivers} from './section-slivers.js';
import {addressAtSeconds} from './musical-grid.js';
import {addChartChord,deleteChartChord,editChartChord,validateChart} from './editor.js';
import {spellChord,unspellChord,chartMoved,shownKey,songKeyForSpelling,spellingSignature} from './spelling.js';
import {applyCompactFold,applyCompactRange,compactRangeChoices,compactEditTargets,compactFoldChoices,compactJumpTargets,hasCompactPreferences,resetCompactPreferences,suggestRepeats,writeOutRepeat} from './compact-chart.js';
import {planPageEdit} from './chart-edits.js';
import {copyTargets,copyGroup,copySectionLyrics,chordCopyTargets,copySectionChords} from './chart-copy.js';
import {applyRows} from './row-layout.js';
import {beatsLabel} from './bar-lengths.js';
import {createTiming} from './chart-timing.js';
import {DEFAULT_ZOOM,stepZoom,ZOOM_LEVELS,autoSnap} from './timing-geometry.js';
import {TOOL_ART,toolCursor,CHART_TOOLS,CHART_FOR_KEY} from './tool-icons.js';
import {renderRail} from './tool-rail.js';
import {detectFadeOut} from './fade-out.js';
import {placeCues,addCues,editCue,cueWords} from './chart-cues.js';
import {followHeld,releaseFollow} from './desk-follow.js';

const el=(tag,cls='',text)=>{const n=document.createElement(tag);n.className=cls;if(text!==undefined)n.textContent=text;return n;};
const finite=Number.isFinite;
const pad2=n=>String(n).padStart(2,'0');
const clock=s=>finite(s)?Math.floor(s/60)+':'+String(Math.floor(s%60)).padStart(2,'0'):'';
export const CHORD_SUGGESTIONS=['C','Cm','C7','Cmaj7','D','Dm','D7','Dsus4','E','Em','E7','F','Fm','F#','F#m','G','G7','Gsus4','A','Am','A7','Asus4','B','Bm','Bb','Eb','Ab','Db','C/E','D/F#','G/B','Am7','Dm7','Em7','Bm7','Cadd9','N'];
const nameKey=name=>String(name||'').toLowerCase().replace(/[^a-z]/g,'');
const joinWords=tokens=>tokens.map((t,i)=>t.text+(i<tokens.length-1&&!joinsNext(t.text)?' ':'')).join('');
const SHIFT_DELAY=150;
const PAST_END=4;        // bars after the chart's end the Edit tool shows faded, so its end cap can be dragged back out over them    // holding Shift shows Timing after this long, so Shift+key shortcuts never flash it

// What each place on the chart does, for its tooltip (shown only while the chart does that: see zone()).
const ZONES={
  chords:{title:'Type the chords',art:'write',tip:'Type this row’s chords the way you type lyrics: A to G with # or b (Em7, F#m, Bb/D). Unchanged chords keep their timing; a new one splits the chord before it.'},
  words:{title:'Type the lyrics',art:'write',tip:'Type this row’s lyrics. The other words spread out between the ones you have pinned in time.'},
  name:{title:'Rename the section',art:'write',tip:'Type a new name for this section.'},
  split:{title:'Split the section',art:'cut',tip:'Start a new section at this bar. Nothing is lost, and joining puts them back together.'},
  join:{title:'Join sections',art:'glue',tip:'Glue this section onto the one above it.'},
  barline:{title:'Join two bars',art:'barlines',tip:'Remove this barline, so the bars on either side become one.'},
  beat:{title:'Split the bar',art:'barlines',tip:'Start a new bar on this beat.'},
  word:{title:'Move in time',art:'words',tip:'Drag the word onto a beat to pin it there. The other words between pins spread out on their own.'},
  chord:{title:'Move in time',art:'words',tip:'Drag the chord to start on another beat. The chord before it holds on until then.'},
  fold:{title:'Choose the bars yourself',art:'repeat',tip:'Click the bar number where the repeated chords start, then the one where they end, and choose how to write them: 4 bars ×2, 2 bars ×4, and so on.'},
  band:{title:'Write as a repeat',art:'repeat',tip:'These bars play the same chords again. Click to write them once with repeat signs and a count, like G C D C (×2).'},
  regroup:{title:'Change this repeat',art:'repeat',tip:'Group this repeat another way (4 bars ×2 or 2 bars ×4, say), or remove the repeat so every bar is written out again.'},
  cue:{title:'Write a cue',art:'cue',tip:'Type a short note for this moment, like “pick scratch” or “count-in”. It sits above the chord and leaves the chord as it is.'},
  syllable:{title:'Slice the word',art:'syllable',tip:'Click between two letters to cut the word there, so each piece can be sung on its own note (de-sire, or yeaaa-aah). The word still reads whole, and no dash is added.'},
  unsplit:{title:'Join the pieces',art:'unsplit',tip:'This small dot is where the word was cut. Click it to join the two pieces back into one word.'},
  end:{title:'Move the end',art:'end',tip:'Drag the end of the chart back onto an earlier barline to leave out the last bars, like a chord ringing out. The recording still plays to the end. Drag it out again to bring them back.'},
  cueEdit:{title:'Retype the cue',art:'cue',tip:'Change the words of this cue, or empty it to remove it.'},
};
// acts: 'edit', 'time', 'fold' (the Repeats tool) or 'slice', when the place only does this while the chart does (its data-acts, tooltips.js)
function zone(node,name,acts){
  const z=ZONES[name];node.dataset.tipTitle=z.title;node.dataset.tip=z.tip;node.dataset.tipArt=TOOL_ART[z.art]||'';
  if(acts)node.dataset.tipActs=acts;
  return node;
}

// A chord as it may be typed: a letter A to G, a sharp or flat, then anything (m7, sus4, /F#). N is a break in the music.
const CHORD=/^(N|[A-G](#|b)?[^\s]*)$/;
export function chordTokens(text){
  const tokens=String(text??'').replace(/♯/g,'#').replace(/♭/g,'b').trim().split(/\s+/).filter(Boolean);
  const bad=tokens.find(t=>!CHORD.test(t));
  if(bad)throw Error('“'+bad+'” is not a chord. Start each chord with a letter from A to G (with # or b after it), like Em7 or F#m.');
  return tokens;
}
// How the typed chords line up with the ones there were: unchanged chords keep their place, and what changed in between is retyped,
// removed or added. Returns [{type:'keep'|'replace'|'delete'|'insert', from (old index), to (new index)}] in order.
export function alignChords(before,after){
  const n=before.length,m=after.length,dp=Array.from({length:n+1},()=>new Array(m+1).fill(0));
  for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--)dp[i][j]=before[i]===after[j]?dp[i+1][j+1]+1:Math.max(dp[i+1][j],dp[i][j+1]);
  const ops=[];let i=0,j=0,dels=[],ins=[];
  const flush=()=>{const pair=Math.min(dels.length,ins.length);for(let k=0;k<pair;k++)ops.push({type:'replace',from:dels[k],to:ins[k]});
    for(const d of dels.slice(pair))ops.push({type:'delete',from:d});for(const a of ins.slice(pair))ops.push({type:'insert',to:a});dels=[];ins=[];};
  while(i<n||j<m){
    if(i<n&&j<m&&before[i]===after[j]){flush();ops.push({type:'keep',from:i,to:j});i++;j++;}
    else if(j<m&&(i===n||dp[i][j+1]>=dp[i+1][j]))ins.push(j++);
    else dels.push(i++);
  }
  flush();return ops;
}

export function mountChartPage(root,handlers={}){
  const fixing={a:null,b:null};                      // the Repeats tool: the first and last bar numbers clicked, to write those bars as a repeat
  let fixSel={ids:new Set()},foldGroup=null;
  // The Repeats tool: the stretches that play the same chords again (suggestRepeats), each bar's place in one (by its measure), and the one clicked.
  let bands=[],bandOf=new Map(),repeatPick=null;
  let data=null,model=null,key=null,mode='nav',scope='occurrence',wordView='line',snapping=true,zoom=DEFAULT_ZOOM,draft=null,saving=false,last=null;
  let editing=null;                                  // the one row being typed into: {groupId, kind:'chords'|'words', focus}
  let finalBar=null;                                 // the chart's last bar: its end cap moves the end of the chart
  // Timing: the pass whose words are being placed ({groupId, pass}, set by clicking a word). Its melody is drawn strongest, whatever the
  // playhead is playing, so a word is always lined up against its own notes. It stays until another word is clicked or Timing is left.
  let positioning=null;
  const held={ctrl:false,shift:false};let tool='play',shiftTimer=null;
  const targetPass={},seekPass={};let pendingName=null;
  let refs={chunks:[],groups:[],sections:[],lanes:[],words:[],chords:[],slots:[],editors:[],repeats:[],cues:[]},occById=new Map(),cueMap=new Map();
  // The note bar and the status line live outside the chart (the app hands in elements for them); on its own the page makes its own.
  const page=el('div','chart-flow'),notices=el('div','chart-notices'),message=el('p','chart-message'),dock=handlers.dock||el('div','tool-dock'),noteHost=handlers.note||el('div','tool-note'),statusHost=handlers.status||el('div','tool-status');message.setAttribute('role','status');
  root.replaceChildren(...(handlers.dock?[]:[dock]),...(handlers.note?[]:[noteHost]),...(handlers.status?[]:[statusHost]),notices,page);root.dataset.mode=mode;root.dataset.acts='';root.dataset.tool=tool;
  for(const name of Object.keys(TOOL_ART))root.style?.setProperty?.('--cur-'+name,toolCursor(name));
  root.style?.setProperty?.('--cur-glue-bars',toolCursor('glue',90));
  root.style?.setProperty?.('--cur-snip',toolCursor('snip'));root.style?.setProperty?.('--cur-glue-up',toolCursor('glue',0,[16,31]));   // drawn above a word, never on it
  root.onwheel=e=>{
    if(mode!=='timing'||!e.ctrlKey)return;e.preventDefault?.();e.stopPropagation?.();     // the page's own zoom must not zoom as well
    if(handlers.onZoomWheel)handlers.onZoomWheel(e);else api.zoomBy(e.deltaY<0?1:-1);
  };
  const suggestions=el('datalist');suggestions.id='chord-list';for(const c of CHORD_SUGGESTIONS){const o=el('option');o.value=c;suggestions.append(o);}

  const timing=createTiming({
    getData:()=>data,getModel:()=>model,getSnap:()=>snapping?autoSnap(zoom):'free',getZoom:()=>zoom,get refs(){return refs;},
    editBars:handlers.onBarEdit?change=>Promise.resolve(handlers.onBarEdit(change)).catch(e=>fail(e)):null,commit:(candidate,label)=>commitPlain(candidate,label),fail:e=>fail(e),say:text=>{message.textContent=text;},blocked:()=>blocked(),rerender:()=>render(),
    seek:(seconds,g,pass)=>{if(g&&pass)seekPass[g.id]=pass;seek(seconds);},seekChunk:(g,chunk)=>seekChunk(g,chunk),moveChord:(g,chunk,address)=>moveChord(g,chunk,address),splitZone:(n,g,bar)=>barZones(n,g,bar,true),
    zone,dragEnded:()=>refreshView(),
    cuesAt:key=>cueMap.get(key)||[],
    isTime:e=>isTime(e),isEdit:e=>isEdit(e),
    positioning:(g,pass)=>{positioning={groupId:g.id,pass:pass||1};last=null;if(data?.transport)updatePlayback(data.transport);},
  });
  const notify=()=>handlers.onDraftChange?.({draft:!!draft?.dirty,saving,failed:!!draft?.failed});
  // An error is shown once, in the app's alert bar at the top (where every view shows its errors); the line under the chart keeps only its
  // own notes ("Released. …"). Without that bar (a chart mounted on its own), the line shows the error instead.
  const fail=e=>{if(handlers.onError){message.textContent='';handlers.onError(e);}else message.textContent=e?.message||String(e);};
  const context=()=>({documentId:data.documentId,revision:data.revision});

  // ----- which pass? Playback wins while it is inside the group; otherwise the last pass you chose; otherwise the first. -----
  function playingPass(groupId){const t=last?.target;return t&&t.groupId===groupId?t.passNumber:null;}
  const passForSeek=g=>playingPass(g.id)??seekPass[g.id]??1;
  const passForEdit=g=>targetPass[g.id]??playingPass(g.id)??1;
  function occurrenceFor(groupId,slotId,pass){return model.projection.occurrences.find(o=>o.groupId===groupId&&o.slotId===slotId&&o.passNumber===pass)||null;}

  function seek(seconds){if(!finite(seconds))return;Promise.resolve(handlers.onSeek?.(seconds)).catch(fail);}
  function blocked(){
    if(saving){message.textContent='Saving… one moment.';return true;}
    if(draft?.dirty){message.textContent='Press Enter to keep your change or Esc to drop it first.';draft.node?.focus?.();return true;}
    return false;
  }

  // ======================= the tool, and the keys that help =======================
  // The tool picked in the rail decides what a click does. Ctrl swaps Play and Edit while it is held (a quick fix while playing, or a
  // quick jump while editing) and Shift shows Timing while it is held. Ctrl is read from the keyboard and from each click, in case it
  // went down while another window had focus.
  const typing=t=>!!t&&(t.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName||''));
  const active=()=>!!data&&(handlers.isActive?.()??true);
  const isEdit=e=>(tool==='edit')!==!!e?.ctrlKey;
  const isCue=e=>tool==='cue'&&!e?.ctrlKey;              // Ctrl over the Cue tool edits, as it does over Play
  const isTime=e=>tool==='timing'||!!e?.shiftKey;
  const inTool=(name,e)=>tool===name&&!e?.ctrlKey&&mode!=='timing';   // Slice and Repeats work on the chart as written; Ctrl still edits
  // What the chart does now, for the styles and the tooltips: edit (the Edit tool, or Ctrl over another), time (drawn in time), fold.
  function paintActs(){
    root.dataset.acts=[(tool==='edit')!==held.ctrl&&'edit',mode==='timing'&&'time',tool==='repeats'&&!held.ctrl&&mode!=='timing'&&'fold',tool==='slice'&&!held.ctrl&&mode!=='timing'&&'slice',tool==='cue'&&!held.ctrl&&'cue'].filter(Boolean).join(' ');
    root.dataset.tool=tool;
  }
  // Switching to or from the chart in time keeps the playhead where it was on screen (keepPlayhead), not the top row.
  function refreshView(){
    paintActs();
    const wanted=tool==='timing'||held.shift?'timing':'nav';
    if(wanted===mode||timing.isDragging()||draft?.dirty||saving||editing)return;
    mode=wanted;foldGroup=null;repeatPick=null;fixing.a=fixing.b=null;
    keepPlayhead(render);paintActs();handlers.onModeChange?.(mode);
  }
  function keyDown(e){
    if(!active())return;
    if(e.key==='Control'){if(!held.ctrl){held.ctrl=true;paintActs();}return;}
    if(e.key==='Shift'){
      if(e.repeat||typing(e.target)||e.ctrlKey||e.altKey||e.metaKey)return;
      clearTimeout(shiftTimer);shiftTimer=setTimeout(()=>{shiftTimer=null;held.shift=true;refreshView();},SHIFT_DELAY);
      return;
    }
    if(shiftTimer){clearTimeout(shiftTimer);shiftTimer=null;}         // Shift+something: a shortcut, not Timing
  }
  function keyUp(e){
    if(e.key==='Control'){held.ctrl=false;paintActs();return;}
    if(e.key!=='Shift')return;
    if(shiftTimer){clearTimeout(shiftTimer);shiftTimer=null;}
    if(held.shift){held.shift=false;refreshView();}
  }
  function allUp(){held.ctrl=held.shift=false;if(shiftTimer){clearTimeout(shiftTimer);shiftTimer=null;}refreshView();}
  const doc=root.ownerDocument||(typeof document!=='undefined'?document:null);
  const onPointer=e=>{if(!!e.ctrlKey!==held.ctrl){held.ctrl=!!e.ctrlKey;paintActs();}};
  doc?.addEventListener?.('keydown',keyDown,true);doc?.addEventListener?.('keyup',keyUp,true);doc?.addEventListener?.('pointerdown',onPointer,true);
  if(typeof window!=='undefined')window.addEventListener?.('blur',allUp);

  // ======================= rendering =======================
  // A break where the band stops (an N chord inside the song) is drawn as rest symbols for its length: a quarter rest for one beat
  // of 4/4, a whole rest for a whole bar. A length that is not a sum of a few plain rests shows only its space, as before.
  const RESTS=[[4,'\u{1D13B}','whole'],[2,'\u{1D13C}','half'],[1,'\u{1D13D}','quarter'],[.5,'\u{1D13E}','eighth'],[.25,'\u{1D13F}','sixteenth']];
  function restSymbols(chunk,bar){
    const m=bar.measure,n=m?.beats?.length;if(!n||!(m.end>m.start)||!(chunk.end>chunk.start))return null;
    const beats=(chunk.end-chunk.start)/((m.end-m.start)/n);
    if(beats>=n-.1)return {glyphs:RESTS[0][1],name:'Rest for the whole bar'};
    let quarters=beats*4/(m.meter?.[1]||4);const glyphs=[],names=[];
    for(const [size,glyph,name] of RESTS){while(quarters>=size-.08&&glyphs.length<3){glyphs.push(glyph);names.push(name);quarters-=size;}}
    if(!glyphs.length||Math.abs(quarters)>.08)return null;
    return {glyphs:glyphs.join(''),name:'Rest: '+names.join(' + ')+(names.length>1?' rests':' rest')};
  }
  // no chord (a break in the music) is simply a gap
  // a chord that is still held from the bar before is left blank, like a written chart; a silence shows the rest symbol
  function chordLabel(chunk){if(isNoChordLabel(chunk.label)||chunk.continued)return '';return spellChord(chunk.label,chunk.start);}   // at its own time: a show can change the pitch partway
  function renderChord(g,bar,chunk){
    const holder=el('span','chord-line'),b=el('button','chord'+(isNoChordLabel(chunk.label)?' rest':chunk.continued?' held':''),chordLabel(chunk));b.type='button';b.dataset.chunk=chunk.key;
    if(chunk.continued&&!isNoChordLabel(chunk.label)){const held='Still holding '+spellChord(chunk.label,chunk.start);b.title=held;b.setAttribute('aria-label',held);}
    if(isNoChordLabel(chunk.label)){const r=restSymbols(chunk,bar);if(r){b.append(el('span','rest-glyph',r.glyphs));b.setAttribute('aria-label',r.name);b.title=r.name;}}
    zone(b,'chords','edit');
    b.onclick=e=>{if(isCue(e))startCue(g,chunk);else if(isEdit(e))startChords(g,chunk);else if(!inTool('repeats',e))seekChunk(g,chunk);};   // with Repeats, the click goes on to the bar
    holder.append(b);
    if(chunk.repeat>1){const r=el('span','repeat','(×'+chunk.repeat+')');r.setAttribute('aria-label','Played '+chunk.repeat+' times');zone(r,'regroup','fold');   // with the Repeats tool, change how it is written
      r.onclick=e=>{if(inTool('repeats',e)){e.stopPropagation?.();openFold(g);}};holder.append(r);refs.repeats.push({node:r,chunk,group:g,text:r.textContent});}
    refs.chords.push({node:b,chunk,group:g});return holder;
  }
  // Lyric lines whose words in a chunk follow one another in time share one line of text (the words in the order they are sung); only lines that
  // really overlap in time (another pass, say) get a line each. So a pickup of the next line, or a line sung right after another, sits on the same
  // baseline instead of dropping to a line of its own. A line with nothing in the chunk draws nothing, unless nothing else is there.
  // A repeated row has one line of words per pass: every word sung in that pass, whichever typed line it comes from, in the order sung.
  // Every chunk draws one line per pass (empty or not), so the lines of a pass stay level across the row.
  function laneSlots(g,chunk){
    const skip=new Set(),extra=new Map();
    if(g.passCount>1){
      const host=new Map();
      g.lanes.forEach((lane,i)=>{
        if(lane.flow)return;
        if(!host.has(lane.passNumber)){host.set(lane.passNumber,i);extra.set(i,[]);}else skip.add(i);
      });
      // each word goes on the line of the pass it is sung in ("But we" at the end of pass 1 leads into pass 2's line, but is heard in pass 1)
      g.lanes.forEach((lane,i)=>{
        if(lane.flow)return;
        for(const t of chunk.lanes[i]||[])extra.get(host.get(t.passNumber)??host.get(lane.passNumber)).push(t);
      });
      const at=t=>finite(t.seconds)?t.seconds:finite(t.displaySeconds)?t.displaySeconds:Infinity;
      for(const tokens of extra.values())tokens.sort((a,b)=>at(a)-at(b));   // a stable sort: words with no time keep their typed order
      return {skip,extra};
    }
    let host=-1,tokens=[],last=-Infinity;
    const close=()=>{if(host>=0&&tokens.length)extra.set(host,tokens);};
    g.lanes.forEach((lane,i)=>{
      if(lane.flow)return;
      const mine=chunk.lanes[i]||[];
      if(host<0){host=i;tokens=[...mine];last=mine.at(-1)?.displaySeconds??-Infinity;return;}
      if(!mine.length){skip.add(i);return;}
      if(!tokens.length||mine[0].displaySeconds>=last-1e-6){tokens=tokens.concat(mine);last=mine.at(-1).displaySeconds;skip.add(i);return;}
      if(mine.at(-1).displaySeconds<=tokens[0].displaySeconds+1e-6){tokens=mine.concat(tokens);skip.add(i);return;}    // sung before the others
      close();host=i;tokens=[...mine];last=mine.at(-1).displaySeconds;     // overlaps: a line of its own
    });
    close();
    return {skip,extra};
  }
  function renderLaneSlot(g,bar,chunk,lane,laneIndex,first,merged=null){
    const tokens=merged||chunk.lanes[laneIndex]||[],holder=el('span','lane'),slot=zone(el('span','lyr'),'words','edit');slot.dataset.lane=String(laneIndex);slot.dataset.pass=String(lane.passNumber);
    if(first&&g.passCount>1){
      const tag=el('span','lane-tag',String(lane.passNumber));tag.title='Pass '+lane.passNumber;
      tag.onclick=e=>{e?.stopPropagation?.();seekPass[g.id]=lane.passNumber;};
      refs.lanes.push({tag,group:g,lane});holder.append(tag);
    }
    if(!lane.pickup)slot.onclick=e=>{if(isEdit(e)){e.stopPropagation?.();startWords(g,lane.passNumber);}};   // a pickup here belongs to another section's line
    holder.append(slot);refs.slots.push({node:slot,group:g,lane});
    tokens.forEach((t,i)=>{
      const w=el('span','w',shownPiece(t.text)+(i<tokens.length-1&&!joinsNext(t.text)?' ':''));
      w.dataset.line=String(t.line);w.dataset.offset=String(t.offset);
      w.onclick=e=>{if(isEdit(e)||inTool('repeats',e))return;if(inTool('slice',e)){e.stopPropagation?.();sliceAt(w,t,e);return;}if(finite(t.seconds)){seekPass[g.id]=t.passNumber;seek(t.seconds);}};
      if(t.text.endsWith(SPLIT)){w.classList.add('cut');const mark=zone(el('span','split-mark'),'unsplit','slice');w.append(mark);   // a word cut with the Slice tool: a small dot, nothing in the words
        mark.onclick=e=>{if(!inTool('slice',e))return;e.stopPropagation?.();slice(t,Array.from(t.text).length);};}
      if(tool==='slice')sliceable(w,t);
      refs.words.push({node:w,token:t,group:g,lane});slot.append(w);
    });
    return holder;
  }
  // ---------------- the Slice tool: cut a word between two letters, or join it again at its dot ----------------
  // The place between two letters nearest the pointer, in characters from the start of the word (0 when there is none), and its x.
  const isLetter=c=>/[\p{L}\p{M}\p{N}]/u.test(c||'');
  function cutPlace(w,t,x){
    const text=w.firstChild,pieces=Array.from(shownPiece(t.text));if(text?.nodeType!==3||typeof document?.createRange!=='function')return null;
    const xAt=units=>{const r=document.createRange();r.setStart(text,units);r.setEnd(text,units);return r.getBoundingClientRect().left;};
    let best=null,units=0;
    pieces.forEach((c,k)=>{units+=c.length;if(k===pieces.length-1||!isLetter(c)||!isLetter(pieces[k+1]))return;const at=xAt(units),d=Math.abs(at-x);if(!best||d<best.d)best={k:k+1,x:at,d};});
    return best;
  }
  function sliceable(w,t){
    zone(w,'syllable','slice');
    w.onpointermove=e=>{if(!inTool('slice',e)){w.classList.remove('aim');return;}const at=cutPlace(w,t,e.clientX);w.classList.toggle('aim',!!at);if(at)w.style.setProperty('--cut-x',(at.x-w.getBoundingClientRect().left)+'px');};
    w.onpointerleave=()=>w.classList.remove('aim');
  }
  function sliceAt(w,t,e){const at=cutPlace(w,t,e.clientX);if(at)slice(t,at.k);else message.textContent='A word can only be cut between two letters.';}
  async function slice(t,at){
    if(blocked())return;
    try{const plan=planPageEdit.cutWord({content:data.content,sectionId:t.sectionId,line:t.line,offset:t.offset+at});await commitPlain(plan.candidate,plan.label);}catch(e){fail(e);}
  }
  function renderChunk(g,bar,chunk,edit){
    const node=el('span','chunk'),cell={node,group:g,chunk};node.dataset.chunk=chunk.key;
    node.append(renderCueLane(g,chunk));
    const chord=renderChord(g,bar,chunk);node.append(chord);
    if(edit?.kind==='chords')chord.classList.add('held');                 // while the row's chords are typed, its line lies over them
    if(edit?.kind!=='words'&&!typedWords()){const plan=laneSlots(g,chunk);g.lanes.forEach((lane,i)=>{if(!plan.skip.has(i))node.append(renderLaneSlot(g,bar,chunk,lane,i,bar===g.bars[0]&&chunk===bar.chunks[0],plan.extra.get(i)||null));});}
    refs.chunks.push(cell);return node;
  }
  // ---------------- Line by line: the words as typed, one line under each line of bars ----------------
  // Line by line, the words are not spread out under the chords they are sung on (True timing does that): each line of bars has the words
  // sung in it underneath, as one line of plain typed text per pass (or per line of lyrics that overlaps another), crossing barlines.
  // Each bar remembers its words (by the lane they are drawn on); after the bars are laid out in lines, every line gets its words.
  const typedWords=()=>wordView==='line'&&mode!=='timing';
  function barWords(g,bar){
    const words=new Map();
    for(const chunk of bar.chunks){
      const plan=laneSlots(g,chunk);
      g.lanes.forEach((lane,i)=>{if(lane.flow||plan.skip.has(i))return;const tokens=plan.extra.get(i)||chunk.lanes[i]||[];if(!words.has(i))words.set(i,[]);words.get(i).push(...tokens);});
    }
    return words;
  }
  function placeRowWords(entry){
    const {model:g,bars}=entry;if(!bars||!entry.barNodes)return;
    for(const n of entry.lineWords||[])n.remove?.();
    if(entry.wordRefs){const gone=new Set(entry.wordRefs);refs.words=refs.words.filter(r=>!gone.has(r));refs.slots=refs.slots.filter(r=>!gone.has(r));refs.lanes=refs.lanes.filter(r=>!gone.has(r));}
    entry.lineWords=[];
    const before={words:refs.words.length,slots:refs.slots.length,lanes:refs.lanes.length};
    // the lines of bars, as the layout broke them (no layout yet: one line)
    const lines=[[]];
    for(const n of entry.barNodes){lines.at(-1).push(n);if(n.classList?.contains?.('row-end')||String(n.className).split(' ').includes('row-end'))lines.push([]);}
    if(!lines.at(-1).length)lines.pop();
    lines.forEach((nodes,k)=>{
      const words=new Map();
      for(const n of nodes)for(const [i,tokens] of n._words||[]){if(!words.has(i))words.set(i,[]);words.get(i).push(...tokens);}
      const shown=[...words.keys()].sort((a,b)=>a-b).filter(i=>g.passCount>1||words.get(i).length);
      if(!shown.some(i=>words.get(i).length))return;
      const box=el('div','line-words');
      for(const i of shown)box.append(renderLaneSlot(g,null,null,g.lanes[i],i,k===0,words.get(i)));
      const last=nodes.at(-1);if(typeof last.after==='function')last.after(box);else bars.append(box);
      entry.lineWords.push(box);
    });
    entry.wordRefs=[...refs.words.slice(before.words),...refs.slots.slice(before.slots),...refs.lanes.slice(before.lanes)];
  }
  // The Edit tool's places on a bar: the strip above it starts a new section there, its barline joins it to the bar before, a beat splits it.
  function barZones(n,g,bar,splitOnly=false){
    if(canCut(bar.start)){
      const strip=zone(el('button','zone-split'),'split');strip.type='button';strip.tabIndex=-1;strip.setAttribute('aria-label','Start a new section at bar '+bar.number);
      strip.onclick=e=>{e?.stopPropagation?.();splitAt(bar.start);};n.append(strip);
    }
    if(splitOnly)return;
    const measures=model.measures,at=bar.measure&&bar.mapped?measures.findIndex(m=>m.id===bar.measure.id):-1;
    if(!handlers.onBarEdit||at<0)return;
    const measure=bar.measure,beats=measure.beats?.length||0;
    if(at>0){
      const line=zone(el('button','zone-barline'),'barline');line.type='button';line.tabIndex=-1;line.setAttribute('aria-label','Join bar '+bar.number+' with the bar before it');
      line.onclick=e=>{e?.stopPropagation?.();if(!blocked())handlers.onBarEdit({removeBars:[measure.start]});};n.append(line);
    }
    for(let j=1;j<beats;j++){
      const tick=zone(el('button','zone-beat'),'beat');tick.type='button';tick.tabIndex=-1;tick.style.left=(j/beats*100)+'%';tick.setAttribute('aria-label','Start a new bar on beat '+(j+1)+' of bar '+bar.number);
      tick.onclick=e=>{e?.stopPropagation?.();if(!blocked())handlers.onBarEdit({addBars:[measure.beats[j]]});};n.append(tick);
    }
  }
  function renderBar(g,bar,index,edit){
    const n=el('div','bar'+(index===g.bars.length-1?' last':'')+(bar.pastEnd?' past-end':''));n.dataset.bar=bar.id;n._bar={g,bar};
    const no=el('span','bar-no',String(bar.number));no.title='Jump to bar '+bar.number;
    no.onclick=e=>{if(isEdit(e))return;if(inTool('repeats',e)){e.stopPropagation?.();pickBar(g,bar);return;}const o=g.bars&&occurrenceFor(g.id,bar.chunks[0]?.slotId,passForSeek(g));seek(o?.start??bar.start);};
    if(tool==='repeats')zone(no,'fold','fold');
    n.append(no);
    if(tool==='repeats'&&mode!=='timing')tintRepeat(n,g,bar,index);
    // A bar that is shorter or longer than the usual one says so, informally; a real change of meter keeps its signature.
    if(bar.odd)n.append(el('span','bar-meter odd',beatsLabel(bar.beatCount)));
    else if(bar.meterChange&&bar.meter)n.append(el('span','bar-meter',bar.meter.join('/')));
    if(!edit)barZones(n,g,bar);
    for(const chunk of bar.chunks)n.append(renderChunk(g,bar,chunk,edit));
    if(typedWords()){if(edit?.kind!=='words')n._words=barWords(g,bar);}
    else if(!bar.chunks.length&&edit?.kind!=='words')for(const [i,lane] of g.lanes.entries())if(!lane.pickup)n.append(renderLaneSlot(g,bar,{key:null,slotId:null,lanes:{}},lane,i,false));
    if(bar===finalBar){n.classList.add('final');n.append(endCap());}
    return n;
  }
  // ---------------- the Repeats tool: tint the bars that play the same chords again ----------------
  // A stretch you could write as a repeat is tinted (neighbouring ones in two shades, so where one ends shows), with how it would be written
  // on its first bar; a stretch written as a repeat already is tinted darker. A click on either shows the choices in the note bar.
  // Once a stretch is clicked, its label turns into the "Write as …" buttons themselves, right above the bars they write (slowly
  // swelling, so the eye finds them); the line under the chart only says what the stretch is.
  function tintRepeat(n,g,bar,index){
    const id=bar.measure?.id;
    if(fixSel.ids.has(id))n.classList.add('rep-picked');
    if(fixSel.info?.measureIds?.[0]===id)n.append(choiceButtons(pickChoices()));
    if(g.passCount>1){
      n.classList.add('rep-band','rep-written');if(foldGroup===g.id)n.classList.add('band-on');
      if(index===0)n.classList.add('band-start');if(index===g.bars.length-1)n.classList.add('band-end');
      zone(n,'regroup','fold');n.onclick=e=>{if(inTool('repeats',e))openFold(g);};
      if(index===0&&foldGroup===g.id)n.append(choiceButtons(foldChoices()));
      return;
    }
    const at=bandOf.get(id);if(!at)return;
    const {band,first,last}=at;
    n.classList.add('rep-band',band.index%2?'band-b':'band-a');if(repeatPick===band)n.classList.add('band-on');if(first)n.classList.add('band-start');if(last)n.classList.add('band-end');
    zone(n,'band','fold');n.onclick=e=>{if(inTool('repeats',e)){repeatPick=band;fixing.a=fixing.b=null;foldGroup=null;keepPlace(render);}};
    if(!first)return;
    if(repeatPick===band)n.append(choiceButtons(bandChoices()));
    else{const label=el('span','rep-label',band.unit+(band.unit===1?' bar':' bars')+' ×'+band.count);label.setAttribute('aria-hidden','true');n.append(label);}
  }
  function choiceButtons(choices){
    const box=el('span','rep-choices');
    for(const c of choices){
      const b=el('button','fix-choice rep-choice'+(c.plain?' plain':''),c.text);b.type='button';
      b.onclick=e=>{e?.stopPropagation?.();c.run();};b.onpointerdown=e=>e?.stopPropagation?.();
      box.append(b);
    }
    return box;
  }
  // ---------------- the end of the chart ----------------
  // The last bar ends with a final barline (thin, then thick). In the Edit tool it is a handle: drag it onto another barline and the chart
  // ends there (layout.chart_end, chart-presentation.js). The bars after the end are only hidden: the Edit
  // tool shows the next few of them faded, so the end can be dragged back out over them. The recording always plays to its own end.
  function lastBar(m){let found=null;for(const sec of m.sections)for(const g of sec.groups)for(const b of g.bars)if(!b.pastEnd&&b.mapped)found=b;return found;}
  // a bar's barline on the right, as a time in the recording: in a folded repeat, the bar of its last pass
  function endOf(g,bar){
    const id=g.passes?.length>1?sourceMeasureFor(g.passes[0],g.passes.at(-1),bar.id):bar.measure?.id;
    return model.measures.find(m=>m.id===id)?.end??bar.end;
  }
  const barNodes=()=>[...page.querySelectorAll?.('.bar')||[]].filter(n=>n._bar?.bar?.mapped);
  // where the chart would really end with its end set to `seconds` (a bar with a word sung in it is never left out)
  const endFor=seconds=>chartPresentation(data.content,model.measures,data.music?.sound_start,data.music?.sound_end,{chartEnd:seconds}).end;
  async function moveEnd(seconds){
    if(blocked())return;
    if(Math.abs(seconds-model.chartEnd)<1e-3)return;
    if(endFor(seconds)>seconds+2e-3){message.textContent='A word is sung after that barline. Move or release it first.';return;}
    try{const plan=planPageEdit.endChartAt({content:data.content,seconds});await commitPlain(plan.candidate,plan.label);}catch(e){fail(e);}
  }
  function endCap(){
    const cap=zone(el('button','end-cap'),'end','edit');cap.type='button';cap.tabIndex=-1;cap.setAttribute('aria-label','End of the chart');   // a mouse handle, like the Edit tool's other places (← and → stay previous and next bar)
    let drag=null;
    const clear=()=>{for(const n of barNodes())n.classList.remove('end-aim','end-cut');};
    // the barline nearest the pointer, in the row under it
    const aim=e=>{
      let best=null;
      for(const n of barNodes()){
        const r=n.getBoundingClientRect(),dy=e.clientY<r.top?r.top-e.clientY:e.clientY>r.bottom?e.clientY-r.bottom:0,dx=Math.abs(e.clientX-r.right),score=dy*4+dx;
        if(!best||score<best.score)best={n,score};
      }
      return best?.n||null;
    };
    cap.onpointerdown=e=>{
      if(e.button!==0||!isEdit(e)||blocked())return;
      e.preventDefault?.();e.stopPropagation?.();drag={pointer:e.pointerId,target:null};cap.setPointerCapture?.(e.pointerId);cap.classList.add('lifted');
    };
    cap.onpointermove=e=>{
      if(!drag||e.pointerId!==drag.pointer)return;
      const n=aim(e);if(!n||n===drag.target)return;
      drag.target=n;clear();n.classList.add('end-aim');
      const nodes=barNodes(),at=nodes.indexOf(n);nodes.forEach((x,i)=>{if(i>at)x.classList.add('end-cut');});
    };
    const end=e=>{
      if(!drag||e.pointerId!==drag.pointer)return;
      const target=drag.target;drag=null;cap.releasePointerCapture?.(e.pointerId);cap.classList.remove('lifted');clear();
      if(target)moveEnd(endOf(target._bar.g,target._bar.bar));
    };
    cap.onpointerup=end;cap.onpointercancel=cap.onlostpointercapture=e=>{if(!drag)return;drag=null;cap.classList.remove('lifted');clear();};
    cap.onclick=e=>e?.stopPropagation?.();
    return cap;
  }

  // A repeat sign is drawn from plain shapes (a rule and two dots), not gradients: gradients turn into grey blocks in a PDF.
  function repeatSign(side){const sign=el('span','rep-sign '+side);sign.append(el('i','rep-dot a'),el('i','rep-dot b'));return sign;}
  function renderGroup(section,g){
    if(mode==='timing')return timing.renderGroup(section,g);
    const edit=editing?.groupId===g.id?editing:null;
    const row=el('div','row'+(g.lanes.length?' has-lyrics':'')+(edit?' editing':'')),bars=el('div','bars');row.dataset.group=g.id;
    g.model=g;const entry={node:row,model:g};refs.groups.push(entry);
    if(edit&&g.passCount>1){
      const pick=el('span','pass-pick');pick.title=edit.kind==='cue'?'Which pass a new cue goes on':'Which pass your chord changes apply to';
      for(let p=1;p<=g.passCount;p++){const s=el('button','',String(p));s.type='button';s.dataset.pass=String(p);s.onclick=()=>{targetPass[g.id]=p;paintTargets();};pick.append(s);}
      refs.lanes.push({pick,group:g});row.append(pick);
    }
    if(edit?.kind==='chords')row.append(renderChordEditor(g,row));
    g.bars.forEach((bar,i)=>{
      const node=renderBar(g,bar,i,edit);
      // a repeated progression starts and ends with repeat signs (the count stays after the last chord)
      if(g.repeat>1){if(i===0){node.classList.add('rep-start');node.append(repeatSign('start'));}if(i===g.bars.length-1){node.classList.add('rep-end');node.append(repeatSign('end'));}}
      bars.append(node);
    });
    if(typedWords()&&edit?.kind!=='words'){entry.bars=bars;entry.barNodes=bars.children.slice?bars.children.slice():[...bars.children];placeRowWords(entry);}
    // lyric lines that were never placed on the chart: plain text with a way to put them on this row
    if(edit?.kind!=='words')for(const lane of g.lanes.filter(l=>l.flow)){
      const flow=el('div','flow-line'),text=el('span','flow-text',lane.tokens.map(t=>t.text).join(' ')||lane.text);
      flow.append(text);
      if(lane.tokens.length){const place=el('button','add-lyrics','Place on this row');place.type='button';place.onclick=()=>placeFlowLine(g,lane);flow.append(place);}
      bars.append(flow);
    }
    row.append(bars);
    if(edit?.kind==='words')row.append(renderLaneEditors(g,row));
    else if(!g.lanes.some(l=>!l.flow&&!l.pickup)){
      // a row with no words yet: Edit shows a line to type them on
      const add=zone(el('div','lane-add',g.passCount>1?'Click and type the lyrics for pass '+passForEdit(g):'Click and type the lyrics'),'words');
      add.onclick=e=>{e?.stopPropagation?.();startWords(g,passForEdit(g));};row.append(add);
    }
    return row;
  }

  // ======================= the rail, the note bar and the status line =======================
  // The rail is shared with the lead sheet and the MIDI view: whichever is showing draws its own tools in it.
  // during a show the chart is only read: no Edit, Timing or Cue tool (only Play, to follow and jump about), and the rail itself is hidden (performance.css)
  const locked=name=>!!handlers.performing?.()&&name!=='play';
  function renderTools(){
    dock.dataset.owner='chart';
    renderRail(dock,{groups:[CHART_TOOLS.filter(name=>!locked(name))],active:tool,onPick:name=>api.setTool(name)});
    const controls=el('div','tool-controls'),lines=[];
    if(fixing.a)fillRepeatHint(controls,lines);
    else if(repeatPick)fillBandChoices(controls,lines);
    else if(foldGroup)fillFoldChoices(controls,lines);
    else if(tool==='repeats'&&mode!=='timing')lines.push(bands.length?'Tinted bars play the same chords again: click them to write them as a repeat. To choose the bars yourself, click the first and last bar number':'No bars here play the same chords again exactly. To choose bars yourself, click the first and last bar number');
    else if(tool==='slice'&&mode!=='timing')lines.push('Click between two letters of a word to cut it there; click the small dot in a cut word to join it again');
    // the Repeats tool's choices go in the line under the chart, right after what they are about (the toolbar above has no room)
    statusHost.replaceChildren(...(lines.length?[el('span','status-hint',lines.join(' · '))]:[]),...(controls.children.length?[controls]:[]));
    const picking=fixing.a||repeatPick||foldGroup;
    if(picking||tool!=='play'){
      const back=el('button','tool-put-down');back.type='button';back.innerHTML='<kbd>Esc</kbd> '+(picking?'cancel':'back to Play');back.onclick=()=>api.handleKey({key:'Escape'});statusHost.append(back);
    }
    statusHost.append(message);
    noteHost.replaceChildren();
    paintActs();handlers.onToolChange?.(tool);
  }

  // ---------------- the Repeats tool: choose the bars yourself (click the first and last bar number) ----------------
  const barNumber=id=>{const m=model.measures.find(m=>m.id===id);return m?m.number-model.barOffset:'?';};
  const measureIndex=id=>model.measures.findIndex(m=>m.id===id);
  function pickBar(g,bar){
    const src=model.projection.groups.find(x=>x.id===g.id),folded=src?.folded&&src.passes?.length>1;
    const pick=folded?{start:src.passes[0].measureIds[0],end:src.passes.at(-1).measureIds.at(-1)}:{start:bar.id,end:bar.id};
    if(!pick.start||!pick.end)return;
    foldGroup=null;
    if(fixing.a&&fixing.b){fixing.a=pick;fixing.b=null;}else if(!fixing.a)fixing.a=pick;else fixing.b=pick;
    keepPlace(()=>render());
  }
  function fixRange(){
    if(!fixing.a)return null;
    const b=fixing.b||fixing.a,backwards=measureIndex(b.start)<measureIndex(fixing.a.start);
    return backwards?{from:b.start,to:fixing.a.end}:{from:fixing.a.start,to:b.end};
  }
  function fixSelection(){
    const range=fixRange(),none={ids:new Set(),info:null};
    if(!range)return none;
    try{const info=compactRangeChoices(data.content,data.music,range.from,range.to);return {ids:new Set(info.measureIds||[range.from]),info,range};}catch{return none;}
  }
  // The steps go in the status line (`lines`), the choices and links in the bar above it (`controls`).
  function fillRepeatHint(controls,lines){
    const sel=fixSel;
    if(!fixing.b)lines.push('Bar '+barNumber(fixing.a.start)+' picked. Now click the bar number where the repeated chords end');
    if(sel.info){
      const info=sel.info;
      if(info?.measureIds){
        lines.push(info.length===1?'Bar '+barNumber(info.measureIds[0]):'Bars '+barNumber(info.measureIds[0])+'–'+barNumber(info.measureIds.at(-1))+' ('+info.length+' bars)');
        if(info.problem)lines.push(info.problem);
        if(pickChoices().length)lines.push('Choose how to write them above the first bar');
      }else if(info?.problem)lines.push(info.problem);
    }
    const again=el('button','fix-link','Start over');again.type='button';again.onclick=()=>{fixing.a=fixing.b=null;keepPlace(()=>render());};controls.append(again);
    if(hasCompactPreferences(data.content)){const reset=el('button','fix-link','Remove every repeat');reset.type='button';reset.onclick=()=>{fixing.a=fixing.b=null;commitPlain(resetCompactPreferences(data.content),'Remove every repeat');};controls.append(reset);}
  }
  // A tinted stretch that plays the same chords again: the ways it can be written as a repeat (4 bars ×2, 2 bars ×4 ...).
  // The choices for the bars picked by hand (every bar is written out unless you choose otherwise).
  function pickChoices(){
    const sel=fixSel;if(!sel.info?.measureIds)return [];
    return (sel.info.choices||[]).filter(c=>!c.expanded).map(choice=>({text:'Write as '+choice.label,run:()=>{try{const next=applyCompactRange(data.content,data.music,model.projection,sel.range.from,sel.range.to,choice);fixing.a=fixing.b=null;commitPlain(next,'Write as a repeat');}catch(e){fail(e);}}}));
  }
  const bandInfo=band=>{try{return compactRangeChoices(data.content,data.music,band.measureIds[0],band.measureIds.at(-1));}catch(e){return {problem:e.message,choices:[]};}};
  function bandChoices(){
    const band=repeatPick;if(!band)return [];
    const from=band.measureIds[0],to=band.measureIds.at(-1);
    return (bandInfo(band).choices||[]).filter(c=>!c.expanded).map(choice=>({text:'Write as '+choice.label,run:()=>{try{const next=applyCompactRange(data.content,data.music,model.projection,from,to,choice);repeatPick=null;commitPlain(next,'Write as a repeat');}catch(e){fail(e);}}}));
  }
  function fillBandChoices(controls,lines){
    const band=repeatPick,from=band.measureIds[0],to=band.measureIds.at(-1),info=bandInfo(band);
    lines.push('Bars '+barNumber(from)+'–'+barNumber(to)+' play the same chords '+band.count+' times');
    if(bandChoices().length)lines.push('Choose how to write them above the first bar');
    else if(info.problem)lines.push(info.problem);
  }
  // A repeat already written as one (its count, or its tinted bars): group it another way, or remove the repeat (every bar written out again).
  function openFold(g){fixing.a=fixing.b=null;repeatPick=null;foldGroup=g.id;keepPlace(render);}
  function foldChoices(){
    const source=model.projection.groups.find(x=>x.id===foldGroup);if(!source)return [];
    return compactFoldChoices(model.projection,source).filter(c=>!c.current).map(choice=>({text:choice.expanded?'Remove repeat':'Write as '+choice.label,plain:choice.expanded,run:()=>{try{foldGroup=null;commitPlain(choice.expanded?writeOutRepeat(data.content,source):applyCompactFold(data.content,data.music,model.projection,source,choice),choice.expanded?'Remove a repeat':'Group a repeat another way');}catch(e){fail(e);}}}));
  }
  function fillFoldChoices(controls,lines){
    const source=model.projection.groups.find(x=>x.id===foldGroup);if(!source)return;
    const all=compactFoldChoices(model.projection,source),current=all.find(c=>c.current),other=all.some(c=>!c.current&&!c.expanded);
    lines.push('Written as '+(current?.label||'a repeat')+'. '+(other?'Group it another way or remove the repeat with the buttons above its first bar':'Remove the repeat with the button above its first bar'));
  }
  // Redrawing (a new view, zoom, a saved edit) keeps the row nearest the top of the view exactly where it was.
  function keepPlace(fn){
    const desk=root.closest?.('.desk')||root.parentElement;
    const top=desk?.getBoundingClientRect?.().top??0,rows=refs.groups||[];
    const anchor=rows.find(r=>r.node.getBoundingClientRect?.().bottom>top+10);
    const id=anchor?.model.id,offset=anchor?anchor.node.getBoundingClientRect().top-top:0,left=desk?.scrollLeft;
    fn();
    const again=refs.groups.find(r=>r.model.id===id);
    if(again&&desk&&desk.scrollTop!==undefined)desk.scrollTo?.({top:desk.scrollTop+again.node.getBoundingClientRect().top-top-offset,left:left??0,behavior:'instant'});
  }
  // Switching between the chart as written and in time keeps your place by the playhead: across, it lands in the middle of the desk
  // (the chart in time is much wider); up and down it stays where it was, or goes to the middle if it was out of sight. With no
  // playhead on the chart, the row nearest the top stays put instead.
  function keepPlayhead(fn){
    const desk=root.closest?.('.desk')||root.parentElement,box=desk?.getBoundingClientRect?.();
    const before=playMark?.isConnected&&playMark.getBoundingClientRect?.();
    if(!box||!before||!desk.scrollTo){keepPlace(fn);return;}
    const seen=before.top>=box.top&&before.bottom<=box.bottom,wantY=seen?before.top-box.top:box.height/2;
    fn();
    const after=playMark?.isConnected&&playMark.getBoundingClientRect?.();if(!after)return;
    desk.scrollTo({left:desk.scrollLeft+after.left-box.left-box.width/2,top:desk.scrollTop+after.top-box.top-wantY,behavior:'instant'});
  }
  // Every redraw keeps the chart where it is on screen: rebuilding empties the page for a moment, which would otherwise scroll it to the top.
  // While the page is rebuilt, the line being typed in is removed and the browser reports it as left: that is not the player leaving it.
  let drawing=false;
  function render(){drawing=true;try{keepPlace(draw);}finally{drawing=false;}}
  function draw(){
    if(!data)return;
    // the Timing tool always shows true timing; typing lyrics always goes line by line
    model=buildChartModel(data.content,data.music,{onsets:data.suggest?data.onsets:null,trueTiming:(mode==='timing'||wordView==='true')&&editing?.kind!=='words',unfoldAt:handlers.pitchSteps?.()||[],pastEnd:tool==='edit'&&mode!=='timing'?PAST_END:0});
    finalBar=lastBar(model);
    refs={chunks:[],groups:[],sections:[],lanes:[],words:[],chords:[],slots:[],editors:[],repeats:[],cues:[]};
    occById=new Map(model.projection.occurrences.map(o=>[o.id,o]));cueMap=placeCues(model,[...(data.content.cues||[]),...(handlers.planNotes?.()||[])]);   // plus the notes of the arrangement playing now (they're its, not the song's)
    notices.replaceChildren();for(const w of model.warnings)notices.append(el('p','chart-notice',w));
    for(const sliver of chartSlivers(data.content.sections,model.measures))notices.append(sliverNotice(sliver));
    fixSel=fixing.a?fixSelection():{ids:new Set()};
    bands=[];bandOf=new Map();
    if(tool==='repeats'&&mode!=='timing'){
      let found=[];try{found=suggestRepeats(data.content,data.music);}catch{}
      for(const r of found){const band={...r,index:bands.length};bands.push(band);r.measureIds.forEach((id,k)=>bandOf.set(id,{band,first:k===0,last:k===r.measureIds.length-1}));}
      if(repeatPick)repeatPick=bands.find(b=>b.measureIds[0]===repeatPick.measureIds[0]&&b.measureIds.length===repeatPick.measureIds.length)||null;
    }else repeatPick=null;
    if(foldGroup&&!model.projection.groups.some(g=>g.id===foldGroup&&g.passes.length>1))foldGroup=null;
    cutTimes=cutPoints();
    renderTools();
    page.replaceChildren();
    for(const section of model.sections){
      const sec=el('section','sec');sec.dataset.section=section.id;sec.dataset.name=nameKey(section.name);
      if(refs.sections.length>0){
        // Edit: the strip above a section glues it onto the one before
        const join=zone(el('button','zone-join'),'join');join.type='button';join.tabIndex=-1;join.setAttribute('aria-label','Join '+section.name+' with the section above');
        join.onclick=e=>{e?.stopPropagation?.();joinWithPrevious(section);};sec.append(join);
      }
      const head=el('header','sec-head'),num=el('span','sec-num',pad2(section.number)),name=zone(el('h3','sec-name',section.name),'name','edit'),time=el('span','sec-time',clock(section.start));
      head.append(num,name,time);
      head.onclick=e=>{if(isEdit(e)){if(e.target===name||name.contains?.(e.target))renameSection(name,section);return;}seek(section.start);};
      name.onclick=e=>{if(isEdit(e)){e.stopPropagation?.();renameSection(name,section);}};
      copyButtons(head,section);
      sec.append(head);refs.sections.push({node:sec,section});
      // Short rows share a line: a one-bar repeat and its neighbours sit side by side while together they fit in a line's worth of bars
      // (bars-per-line). Rows with lyrics keep a line of their own, and the in-time view draws every row on its own.
      const perLine=Math.max(1,data.content?.layout?.bars_per_line||4);let pack=null,packBars=0;
      for(const g of section.groups){
        const row=renderGroup(section,g),count=g.bars?.length||1;
        if(mode==='timing'||editing?.groupId===g.id){pack=null;packBars=0;sec.append(row);continue;}
        // a row with lyrics keeps a line of its own (its words need the width) but still uses the same slots, so its barlines line up too
        const lyrics=!!g.lanes?.length;
        if(lyrics||!pack||packBars+count>perLine){pack=el('div','row-pack');sec.append(pack);packBars=0;}
        // every bar gets an equal share of a line, so barlines (and the end of every full line) line up from row to row
        row.dataset.slots=String(Math.min(perLine,count));row.classList.add('slotted');
        pack.append(row);packBars+=lyrics?perLine:count;
      }
      page.append(sec);
    }
    const fade=fadeOut(),finalSection=refs.sections.at(-1)?.node;
    if(fade&&finalSection)finalSection.append(fadeNote(fade));
    page.append(suggestions);
    layoutRows();
    if(pendingName){const node=page.querySelector?.('[data-section="'+pendingName+'"] .sec-name');const section=model.sections.find(s=>s.id===pendingName);pendingName=null;if(node&&section)renameSection(node,section);}
    root.dataset.mode=mode;last=null;paintTargets();updatePlayback(data.transport);positionEditors();
    const focus=editing&&refs.editors.find(r=>r.id===editing.focus)||refs.editors[0];
    // a line of words gets the cursor at its end, ready to go on typing; the chord line gets it right after the chord that was clicked
    if(editing&&focus){
      focus.node.focus?.();const sel=globalThis.getSelection?.();sel?.selectAllChildren?.(focus.node);sel?.collapseToEnd?.();
      const text=focus.node.firstChild;if(Number.isInteger(focus.caret)&&text?.nodeType===3)sel?.collapse?.(text,Math.min(focus.caret,text.length));
    }
  }

  // A recording that fades out says so after its last bar, and where the fade begins; a click plays from there.
  function fadeOut(){
    const w=data.waveform;if(!w?.peaks)return null;
    return detectFadeOut(w.peaks,w.duration,model.measures.flatMap(m=>m.beats||[]));
  }
  function fadeNote(fade){
    const m=model.measures.find(m=>fade.start>=m.start&&fade.start<m.end),bar=m?m.number-model.barOffset:null;
    const note=el('button','fade-note');note.type='button';note.dataset.tipTitle='The recording fades out';
    note.dataset.tip='The music keeps going but gets quieter until the recording ends. Click to play from where the fade begins.';
    note.append(el('span','fade-mark','↘'),el('b','','Fade out'),...(bar!==null&&bar>0?[el('small','','from bar '+bar)]:[]));
    note.onclick=e=>{if(isEdit(e)||e?.shiftKey)return;seek(fade.start);};
    return note;
  }
  // Share the bars of each row out evenly over its lines (2 + 2, not 3 + 1) and close every line with a barline.
  function layoutRows(){
    if(mode==='timing')return;
    // Each row takes whole slots (a line holds bars-per-line slots): one per bar, or more when its contents (repeat signs, a long
    // chord) need the room, so barlines stay on the same grid from row to row instead of spilling past it.
    const perLine=Math.max(1,data?.content?.layout?.bars_per_line||4);
    for(const pack of root.querySelectorAll?.('.row-pack')||[]){
      const slot=(pack.clientWidth||0)/perLine;
      for(const row of pack.children){
        if(!slot){row.style.width=(Number(row.dataset.slots||perLine)/perLine*100)+'%';continue;}
        row.classList.add('natural');row.style.width='';
        const natural=row.offsetWidth||0;row.classList.remove('natural');
        const slots=Math.min(perLine,Math.max(Number(row.dataset.slots||1),Math.ceil((natural+1)/slot)));
        row.style.width=(slots/perLine*100)+'%';
      }
    }
    for(const entry of refs.groups){const bars=entry.node.querySelector?.('.bars');if(!bars)continue;
      if(entry.lineWords)for(const n of entry.lineWords)n.remove?.();   // measured without the word lines, which then go back under their line of bars
      entry.lineWords=[];applyRows(bars);placeRowWords(entry);}
  }
  if(typeof ResizeObserver==='function'){
    let waiting=false,lastWidth=0;
    new ResizeObserver(()=>{if(waiting||Math.abs(root.clientWidth-lastWidth)<1)return;waiting=true;requestAnimationFrame(()=>{waiting=false;lastWidth=root.clientWidth;layoutRows();});}).observe(root);
    document.fonts?.ready?.then(()=>layoutRows());
  }

  // ======================= playback highlighting =======================
  function paintTargets(){
    for(const r of refs.lanes){
      if(r.tag){r.tag.classList.toggle('target',!!editing&&passForEdit(r.group)===r.lane.passNumber);}
      if(r.pick)for(const b of r.pick.children)b.classList.toggle('on',passForEdit(r.group)===Number(b.dataset.pass));
    }
  }
  // A thin line where the music is, in every mode (reading, typing a row, timing), paused too, moving across the bar by its beats. A repeated row shows it in the pass being played.
  let playMark=null,markIn=null;
  const findBar=(node,id)=>{if(node?.dataset?.bar===id)return node;for(const child of node?.children||[]){const hit=findBar(child,id);if(hit)return hit;}return null;};
  function paintPlayMark(seconds,target,occ){
    const row=target&&refs.groups.find(r=>r.model.id===target.groupId),g=row?.model;
    const measure=occ&&model.measures.find(m=>m.id===occ.measureId),pass=g?.passes?.find(p=>p.number===target.passNumber);
    // by measure id, not position: a row's bars leave out hidden ones (silence before the music starts) that its passes still list
    const index=measure&&pass?pass.measureIds.indexOf(measure.id):-1,barId=index>=0?g.passes[0]?.measureIds[index]:null;
    const bar=barId?findBar(row.node,barId):null;
    if(!bar){playMark?.remove?.();markIn=null;return;}
    if(!playMark){playMark=el('i','playmark');playMark.setAttribute?.('aria-hidden','true');}
    if(markIn!==bar||!(bar.children&&[...bar.children].includes(playMark))){bar.append(playMark);markIn=bar;}
    // across the whole bar by its beats (beat 4 of 4 is three quarters of the way), in reading as in timing; a reading bar's padding
    // (12px before its first chord, 18px after its last) is left out, so beat 1 is at its first chord and the end at its barline
    const beats=[...(measure.beats?.length?measure.beats:[measure.start]),measure.end];let beat=0;
    for(let i=0;i<beats.length-1;i++)if(seconds<beats[i+1]){beat=i+Math.max(0,(seconds-beats[i])/((beats[i+1]-beats[i])||1));break;}
    const part=Math.min(1,beat/(beats.length-1));
    playMark.style.left=mode==='timing'?(part*100)+'%':`calc(12px + ${part.toFixed(4)} * (100% - 30px))`;
  }
  function updatePlayback(transport){
    if(!data)return;data.transport=transport;if(!model)return;
    const seconds=transport.seconds,target=playbackTarget(model,seconds);
    const occ=target?occById.get(target.occurrenceId):null;
    const sig=JSON.stringify([target?.chunkKey,target?.passNumber,target?.sectionId,occ?.id]);
    const wordIndexes=new Map();
    for(const r of refs.groups)for(const [i,lane] of r.model.lanes.entries()){
      const live=!lane.flow&&lane.span&&seconds>=lane.span.start-1e-6&&seconds<lane.span.end&&(r.model.passCount===1||target?.groupId===r.model.id&&target.passNumber===lane.passNumber);
      const placed=lane.tokens.filter(t=>!t.flow);
      wordIndexes.set(lane,live?currentWordIndex(placed.map(t=>({seconds:t.seconds})),seconds):-1);
    }
    // One word is sung at a time: only the line whose word started most recently keeps it lit, across the whole chart. A line's stretch
    // of time runs on after its last word (to the end of its row), and the next line's first words (a pickup, even one drawn in the row
    // before) start inside it; without this, the earlier line's last word would stay lit beside the word being sung.
    {
      const sungAt=lane=>{const i=wordIndexes.get(lane);return i>=0?lane.tokens.filter(t=>!t.flow)[i]?.seconds??-Infinity:-Infinity;};
      const latest=Math.max(-Infinity,...[...wordIndexes.keys()].map(sungAt));
      if(latest>-Infinity)for(const lane of wordIndexes.keys())if(sungAt(lane)<latest)wordIndexes.set(lane,-1);
    }
    paintRepeatCount(target,transport);paintPlayMark(seconds,target,occ);
    const wsig=sig+JSON.stringify([...wordIndexes.values()]);
    const changedTarget=!last||last.sig!==sig;
    if(last&&last.wsig===wsig&&last.mode===mode){last={...last,target};return;}
    last={sig,wsig,mode,target};
    for(const r of refs.cues)r.node.classList.toggle('now',target?.chunkKey===r.chunkKey&&target.passNumber===r.passNumber);
    for(const r of refs.sections)r.node.classList.toggle('now',r.section.id===target?.sectionId);
    if(mode!=='timing')positioning=null;
    for(const r of refs.groups){
      const here=target?.groupId===r.model.id;
      if(here)r.node.dataset.cur=String(target.passNumber);else delete r.node.dataset.cur;
      r.node.classList.toggle('now',here);
      // timing: the melody of the pass whose words are being placed is drawn strongest (or else the one being played; chart-timing.js
      // draws one per pass), and the words of the other passes step back too, as their lines do when reading
      const placing=positioning?.groupId===r.model.id,focus=placing?positioning.pass:here?target.passNumber:null;
      r.node.classList?.toggle('positioning',placing);
      for(const layer of r.node.querySelectorAll?.('.tmelody')||[])layer.classList.toggle('cur',focus!==null&&layer.dataset.pass===String(focus));
      for(const lane of r.node.querySelectorAll?.('.tlane')||[])lane.classList.toggle('dim',focus!==null&&r.model.passCount>1&&lane.dataset.pass!==String(focus));
      if(here&&r.model.passCount>1)seekPass[r.model.id]=target.passNumber;
    }
    // a chord held over from the bar before has an empty spot in this bar: the chord where it began stays lit instead (the nearest one
    // before it, in reading order, that is not itself held)
    let litKey=target?target.chunkKey:null;
    if(litKey){const at=refs.chunks.findIndex(r=>r.chunk.key===litKey);
      if(at>=0&&refs.chunks[at].chunk.continued)for(let i=at-1;i>=0;i--){const c=refs.chunks[i].chunk;
        if(!c.continued){if(c.label===refs.chunks[at].chunk.label)litKey=c.key;break;}}}
    for(const r of refs.chunks)r.node.classList.toggle('now',!!litKey&&r.chunk.key===litKey);
    for(const r of refs.slots)r.node.classList.toggle('dim',!!target&&target.groupId===r.group.id&&r.group.passCount>1&&target.passNumber!==r.lane.passNumber);
    // the words being sung, whichever line of text draws them (a pickup shares the row's own line when they follow one another)
    const sungNow=new Set();
    for(const [lane,idx] of wordIndexes)if(idx>=0){const t=lane.tokens.filter(t=>!t.flow)[idx];if(t)sungNow.add(t);}
    for(const r of refs.words)r.node.classList.toggle('wnow',sungNow.has(r.token));
    for(const r of refs.lanes)if(r.tag)r.tag.classList.toggle('cur',target?.groupId===r.group.id&&target.passNumber===r.lane.passNumber);
    if(changedTarget&&mode==='nav'&&!editing&&transport.playing&&target)followPlayback(target);
  }
  // While a repeated part plays, its (×8) lights up and counts down the passes still to come, down to ×1!! on the last one, and gives a
  // small bump on every beat. Paused, or anywhere else, it is the plain (×8) again.
  /** How many more times this progression plays, counting this time. A show's loop over some of its passes (on their bar lines) multiplies
   *  them: the Solo's four passes looped four times count down from ×16, not ×4 four times over. ∞ while the loop runs until you leave it. */
  function timesLeft(r,target,loop){
    const passes=r.group.passes||[],p=(target.passNumber||1)-1,plain=Math.max(1,r.chunk.repeat-p);
    if(!loop?.enabled||!('left' in loop))return plain;   // a practice loop has no count
    const near=(a,b)=>Math.abs(a-b)<.05,first=passes.findIndex(x=>near(x.start,loop.start)),last=passes.findIndex(x=>near(x.end,loop.end));
    if(first<0||last<first||p<first||p>last)return plain;
    if(loop.left===null)return Infinity;
    return (last-p+1)+(loop.left-1)*(last-first+1)+(passes.length-1-last);
  }
  function paintRepeatCount(target,transport){
    if(!refs.repeats.length)return;
    const seconds=transport.seconds,playing=!!transport.playing;
    let beat=null;
    if(playing){
      const m=model.measures.find(m=>seconds>=m.start&&seconds<m.end);
      if(m){const points=[...m.beats,m.end];let i=0;while(i<points.length-2&&points[i+1]<=seconds)i++;beat={key:m.id+':'+i,length:Math.max(.08,points[i+1]-points[i])};}
    }
    for(const r of refs.repeats){
      const live=playing&&target?.groupId===r.group.id,left=live?timesLeft(r,target,transport.loop):0;
      const text=live?(left===Infinity?'×∞':'×'+left+(left===1?'!!':'')):'(×'+r.chunk.repeat+')';
      if(r.text!==text){r.text=text;r.node.textContent=text;}
      r.node.classList.toggle('live',live);r.node.classList.toggle('last',live&&left===1);
      if(live&&beat&&r.beat!==beat.key){
        r.beat=beat.key;r.node.style?.setProperty?.('--beat-len',beat.length.toFixed(3)+'s');
        r.node.dataset.beat=r.node.dataset.beat==='a'?'b':'a';                 // a fresh animation name restarts the bump on the beat
      }else if(!live&&r.beat){r.beat=null;delete r.node.dataset.beat;}
    }
  }
  // Keep the playing row on screen while playing, without fighting the reader: once you scroll away it waits (desk-follow.js) until the
  // row is back in view, you seek, or you press "Back to the music".
  function followPlayback(target){
    const row=refs.groups.find(r=>r.model.id===target.groupId)?.node;if(!row?.getBoundingClientRect)return;
    const desk=root.closest?.('.desk')||root.parentElement;const box=desk?.getBoundingClientRect?.(),r=row.getBoundingClientRect();
    if(!box||desk.scrollHeight<=desk.clientHeight)return;
    const away=r.top<box.top+box.height*.12||r.bottom>box.top+box.height*.8;
    if(!away){releaseFollow(desk);return;}
    if(!followHeld(desk))row.scrollIntoView?.({block:'center',behavior:'smooth'});
  }
  function seekChunk(g,chunk){
    const pass=passForSeek(g),targets=compactJumpTargets(model.projection,{groupId:g.id,slotId:chunk.slotId}),target=targets.find(t=>t.passNumber===pass)||targets[0];
    seekPass[g.id]=pass;seek(target?.seconds??chunk.start);
  }

  // ======================= saving =======================
  async function commitPlain(candidate,label){
    if(saving)return false;saving=true;notify();
    try{await handlers.onCommit?.(candidate,label,context());message.textContent='';return true;}
    catch(e){fail(e);return false;}
    finally{saving=false;notify();}
  }
  function canEdit(){
    if(handlers.canEdit?.()===false){message.textContent='Wait for the save, or reload the chart before editing again.';return false;}
    return true;
  }
  function stopEditing(){editing=null;draft=null;render();notify();refreshView();}

  // ======================= Cue: short notes above the chords =======================
  // Each chunk has a thin lane above its chord for the cues at its moment, one per pass (a repeated row tags each with its pass). With the
  // Cue tool a click on the chord (or on the lane's +) types a new one right there; a click on a cue retypes it. Enter or a click away keeps
  // it, Esc drops it, and no words removes it. "This pass" writes one cue; "All matching" one in every matching pass.
  function renderCueLane(g,chunk){
    const lane=el('span','cue-lane'),typing=editing?.kind==='cue'&&editing.groupId===g.id&&editing.chunkKey===chunk.key;
    for(const {cue,passNumber} of cueMap.get(chunk.key)||[]){
      if(typing&&editing.cueId===cue.id){lane.append(cueEditor(g,chunk,cue));continue;}
      if(cue.plan){   // a note from the arrangement playing: read here, changed on the Perform tab
        const n=el('button','cue plan');n.type='button';n.title='A note in the arrangement “'+cue.plan+'”, at '+clock(cue.start)+'. It shows only while that arrangement plays. Change it on the Perform tab.';
        if(g.passCount>1)n.append(el('span','cue-pass',String(passNumber)));
        n.append(el('span','cue-text',cue.text));n.onclick=e=>{e?.stopPropagation?.();seekPass[g.id]=passNumber;seek(cue.start);};
        refs.cues.push({node:n,cue,chunkKey:chunk.key,passNumber});lane.append(n);continue;
      }
      const b=el('button','cue');b.type='button';b.title='Cue at '+clock(cue.start)+(g.passCount>1?', pass '+passNumber:'');
      if(g.passCount>1)b.append(el('span','cue-pass',String(passNumber)));
      b.append(el('span','cue-text',cue.text));
      zone(b,'cueEdit','cue');
      b.onclick=e=>{e?.stopPropagation?.();if(isCue(e)||isEdit(e))startCue(g,chunk,cue);else{seekPass[g.id]=passNumber;seek(cue.start);}};
      refs.cues.push({node:b,cue,chunkKey:chunk.key,passNumber});lane.append(b);
    }
    if(typing&&!editing.cueId)lane.append(cueEditor(g,chunk,null));
    else if(chunk.chordId){
      const add=zone(el('button','cue-add'),'cue','cue');add.type='button';add.tabIndex=-1;add.setAttribute('aria-label','Write a cue here');
      add.onclick=e=>{e?.stopPropagation?.();startCue(g,chunk);};lane.append(add);
    }
    return lane;
  }
  function startCue(g,chunk,cue=null){
    if(blocked()||!canEdit())return;
    editing={groupId:g.id,kind:'cue',chunkKey:chunk.key,cueId:cue?.id??null,focus:'cue'};foldGroup=null;keepPlace(render);
  }
  // where a new cue goes: the start of this chord in the pass picked, or in every matching pass with "All matching"
  function cueStarts(g,chunk){
    const occ=occurrenceFor(g.id,chunk.slotId,passForEdit(g))||chunk.occurrence;if(!occ)return [];
    if(scope!=='all-matching')return [occ.start];
    const own=model.projection.occurrences.filter(o=>o.chordId===occ.chordId),nth=own.indexOf(occ);
    return compactEditTargets(model.projection,{groupId:g.id,slotId:chunk.slotId,passNumber:occ.passNumber,scope}).chordIds
      .map(id=>model.projection.occurrences.filter(o=>o.chordId===id)[Math.max(0,nth)]?.start).filter(finite);
  }
  function cueEditor(g,chunk,cue){
    const editor=el('span','cue-type');editor.contentEditable='plaintext-only';editor.spellcheck=true;
    editor.dataset.placeholder='Type a cue: pick scratch';editor.setAttribute('aria-label','Cue');
    const text=cue?.text??'';editor.append(document.createTextNode?document.createTextNode(text):text);
    refs.editors.push({id:'cue',group:g,node:editor,line:editor,row:null,original:text,anchorKey:null});
    let done=false;
    const finish=async save=>{
      if(done)return;
      let words;try{words=save?cueWords(editor.textContent):text;}catch(e){fail(e);editor.focus?.();return;}   // too long: keep typing
      done=true;draft=null;editing=null;
      if(!save||words===text){stopEditing();return;}
      try{
        const next=cue?editCue(data.content,cue.id,words):addCues(data.content,cueStarts(g,chunk),words,()=>crypto.randomUUID());
        render();
        await commitPlain(next,cue?(words?'Edit cue':'Remove cue'):'Add cue');
      }catch(e){fail(e);}
      stopEditing();
    };
    editor.onfocus=()=>{draft={kind:'cue',node:editor,dirty:false,failed:false};notify();};
    editor.oninput=()=>{if(draft?.node!==editor)draft={kind:'cue',node:editor,dirty:false,failed:false};draft.dirty=editor.textContent.trim()!==text;notify();};
    editor.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault?.();finish(true);}else if(e.key==='Escape'){e.preventDefault?.();finish(false);}};
    editor.onblur=()=>finish(true);
    return editor;
  }

  // ======================= Ctrl: the chords of a row, typed like words =======================
  // One chord per item, in order: a chord held over a barline is written once (its later bars show it in brackets).
  function rowChords(g){
    const seen=new Set(),items=[];
    for(const bar of g.bars)for(const chunk of bar.chunks){
      if(!chunk.chordId||chunk.continued||seen.has(chunk.key))continue;seen.add(chunk.key);
      items.push({chunk,text:isNoChordLabel(chunk.label)?'N':spellChord(chunk.label,chunk.start)});
    }
    return items;
  }
  // clicked: the chunk whose chord was clicked, so the cursor lands right after that chord
  function startChords(g,clicked=null){
    if(blocked()||!canEdit())return;
    if(!rowChords(g).length){message.textContent='This row has no chords to type over.';return;}
    editing={groupId:g.id,kind:'chords',focus:g.id+'|chords',chordId:clicked?.chordId??null};foldGroup=null;keepPlace(render);
    // with the chart moved by the pitch control, say plainly which key you're typing in and where the chords are saved
    if(chartMoved())message.textContent=songKeyForSpelling()?`Typing in ${shownKey()}. Saved in ${songKeyForSpelling()}.`:'Typing in the key shown. Saved in the song’s own key.';
  }
  function renderChordEditor(g,row){
    const items=rowChords(g),text=items.map(i=>i.text).join(' '),line=el('div','lane-edit chord-edit'),editor=el('span','lyr chord-type');
    editor.contentEditable='plaintext-only';editor.spellcheck=false;editor.dataset.placeholder='Type the chords: E A B E (N for a rest)';
    editor.append(document.createTextNode?document.createTextNode(text):text);
    // the cursor goes right after the chord that was clicked (or at the end), as a click in a line of words would put it
    const at=items.findIndex(i=>i.chunk.chordId===editing?.chordId),caret=at<0?text.length:items.slice(0,at+1).map(i=>i.text).join(' ').length;
    const ref={id:g.id+'|chords',kind:'chords',group:g,node:editor,line,row,original:text,anchorKey:items[0]?.chunk.key??null,caret};refs.editors.push(ref);
    let done=false;
    const finish=async save=>{
      if(done)return;done=true;const raw=editor.textContent;
      if(!save||raw.replace(/\s+/g,' ').trim()===text){stopEditing();return;}
      try{
        const next=planChordLine(g,items,chordTokens(raw));
        draft=null;editing=null;render();                             // the row closes at once; the save follows
        if(next){await commitPlain(next,'Edit chords');handlers.onChordsTyped?.(chordTokens(raw));}
      }catch(e){fail(e);}
      stopEditing();
    };
    editor.onfocus=()=>{draft={kind:'chords',node:editor,dirty:false,failed:false};notify();};
    editor.oninput=()=>{if(draft?.node!==editor)draft={kind:'chords',node:editor,dirty:false,failed:false};draft.dirty=editor.textContent.trim()!==text;notify();};
    editor.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault?.();finish(true);}else if(e.key==='Escape'){e.preventDefault?.();finish(false);}};
    editor.onblur=()=>finish(true);
    line.append(editor);return line;
  }
  // The new chord line as one edit: the chords that are the same keep their timing, a retyped one keeps its place, a removed one hands
  // its time to its neighbour, and a new one splits the chord before it on the beat nearest its middle. With "All matching" every pass
  // of a repeated row gets the same change.
  function planChordLine(g,items,tokens){
    const ops=alignChords(items.map(i=>i.text),tokens);
    if(ops.every(o=>o.type==='keep'))return null;
    const ids=items.map(({chunk})=>{
      const occ=occurrenceFor(g.id,chunk.slotId,passForEdit(g))||chunk.occurrence;
      return scope==='all-matching'?compactEditTargets(model.projection,{groupId:g.id,slotId:chunk.slotId,passNumber:occ.passNumber,scope}).chordIds:[occ.chordId];
    });
    let next=structuredClone(data.content),after=null;
    const chordOf=id=>next.chords.find(c=>c.id===id);
    const splitAfter=(list,label)=>list.map(id=>{const c=chordOf(id),fresh=crypto.randomUUID();next=addChartChord(next,splitTime(c,data.music),fresh,label);return fresh;});
    // A rest (N) typed in takes one beat, a quarter rest in 4/4, not half a chord: typed before a chord it takes that chord's first beat
    // (the band breaks, then plays it), typed after the row's last chord it takes that chord's last beat. Shift+drag makes it longer.
    const beatsInside=c=>(data.music?.measures||[]).flatMap(m=>m.beats||[]).filter(t=>t>c.start+1e-6&&t<c.end-1e-6);
    const restAt=(c,side)=>{const beats=beatsInside(c);return beats.length?(side==='start'?beats[0]:beats.at(-1)):splitTime(c,data.music);};
    for(const [k,op] of ops.entries()){
      const label=op.to!==undefined?unspellChord(tokens[op.to],items[0]?.chunk.start):null;   // typed in the key shown, saved in the song's own key
      if(op.type==='insert'&&isNoChordLabel(label)){
        const following=ops.slice(k+1).find(o=>o.from!==undefined&&o.type!=='delete');
        if(following){
          const old=ids[following.from],moved=old.map(id=>chordOf(id).label);
          const second=old.map((id,j)=>{const c=chordOf(id),fresh=crypto.randomUUID();next=addChartChord(next,restAt(c,'start'),fresh,moved[j]);return fresh;});
          for(const id of old)next=editChartChord(next,id,{label});
          ids[following.from]=second;after=old;continue;
        }
        if(after){after=after.map(id=>{const c=chordOf(id),fresh=crypto.randomUUID();next=addChartChord(next,restAt(c,'end'),fresh,label);return fresh;});continue;}
      }
      if(op.type==='keep')after=ids[op.from];
      else if(op.type==='replace'){for(const id of ids[op.from])next=editChartChord(next,id,{label});after=ids[op.from];}
      else if(op.type==='delete'){for(const id of ids[op.from])next=deleteChartChord(next,id);}
      else if(after)after=splitAfter(after,label);
      else{
        // before the row's first chord: that chord is split, the new chord takes its first half and it keeps the second
        const first=ops.find(o=>o.from!==undefined&&o.type!=='delete');if(!first)throw Error('Keep at least one of this row’s chords, or retype them, so new chords have a place.');
        const old=ids[first.from],moved=old.map(id=>chordOf(id).label);
        const second=old.map((id,k)=>{const c=chordOf(id),fresh=crypto.randomUUID();next=addChartChord(next,splitTime(c,data.music),fresh,moved[k]);return fresh;});
        for(const id of old)next=editChartChord(next,id,{label});
        ids[first.from]=second;after=old;
      }
    }
    const error=validateChart(next);if(error)throw Error(error);
    return next;
  }

  // ======================= Shift: move a chord in time =======================
  async function moveChord(g,chunk,address){
    if(blocked())return;
    try{
      // The in-time view draws a repeated row's first pass. "This pass" moves the chord of the pass being edited (the one playing, unless
      // one was picked), at the same place in its own bars; "All matching" moves it in every pass.
      const shown=chunk.occurrence,pass=scope==='all-matching'?shown.passNumber:passForEdit(g);
      const occ=occurrenceFor(g.id,chunk.slotId,pass)||shown,rep=g.passes?.[0],own=g.passes?.find(p=>p.number===occ.passNumber);
      const at=rep?rep.measureIds.indexOf(address.measure_id):-1,moved=own&&at>=0&&own.measureIds[at]?{...address,measure_id:own.measureIds[at]}:address;
      const result=planChartChordEdit(data.content,data.music,{chordId:occ.chordId,label:data.content.chords.find(c=>c.id===occ.chordId)?.label??chunk.label,startAddress:moved,scope,
        selection:{groupId:g.id,slotId:chunk.slotId,passNumber:occ.passNumber,chordId:occ.chordId},view:model.projection});
      if(result.conflicts.length){fail(Error(result.conflicts[0].message));render();return;}
      await commitPlain(result.candidate,'Move chord');
    }catch(e){fail(e);render();}
  }

  // ======================= Ctrl: the words of a row, one line per pass =======================
  // Each pass of a row has one editable line under it. It is separate from the chords, so typing never moves them; the words are
  // spread between whatever pins exist when you leave the line. A new line starts at the chord you click and ends with the row.
  function laneItems(g){
    const items=g.lanes.filter(lane=>!lane.pickup).map(lane=>({group:g,lane,passNumber:lane.passNumber,id:g.id+'|'+lane.line+'|'+lane.passNumber}));   // one line can be split between passes (chart-model.js)
    const have=new Set(g.lanes.filter(l=>!l.flow).map(l=>l.passNumber));
    const wanted=g.passCount>1?g.passes.map(p=>p.number).filter(n=>!have.has(n)):(g.lanes.length?[]:[1]);
    for(const n of wanted)items.push({group:g,lane:null,passNumber:n,id:g.id+'|new'+n});
    return items.sort((a,b)=>a.passNumber-b.passNumber);
  }
  function startWords(g,passNumber){
    if(blocked()||!canEdit())return;
    const items=laneItems(g),item=items.find(i=>i.passNumber===passNumber&&i.lane&&!i.lane.flow)||items.find(i=>i.passNumber===passNumber)||items[0];
    editing={groupId:g.id,kind:'words',focus:item?.id};foldGroup=null;keepPlace(render);
  }
  function renderLaneEditors(g,row){
    const box=el('div','lane-edits');
    for(const item of laneItems(g)){
      const tokens=item.lane?.tokens||[],text=joinWords(tokens),line=el('div','lane-edit'),editor=el('span','lyr');
      if(g.passCount>1){
        const tag=el('span','lane-tag',String(item.passNumber));tag.title='Pass '+item.passNumber+' · click to make chord changes apply to it';
        tag.onclick=e=>{e?.stopPropagation?.();targetPass[g.id]=item.passNumber;paintTargets();};
        refs.lanes.push({tag,group:g,lane:{passNumber:item.passNumber}});line.append(tag);line.classList.add('tagged');
      }
      editor.contentEditable='plaintext-only';
      editor.dataset.placeholder=item.lane?'…':(g.passCount>1?'Click and type the lyrics for pass '+item.passNumber:'Click and type the lyrics');
      editor.append(document.createTextNode?document.createTextNode(text):text);
      const ref={...item,node:editor,line,row,original:text,anchorKey:tokens[0]?.chunkKey??null};
      editor._lane=ref;refs.editors.push(ref);wireLane(ref);line.append(editor);
      if(item.lane?.flow){const place=el('button','add-lyrics','Place on this row');place.type='button';place.onclick=()=>placeFlowLine(g,item.lane);line.append(place);}
      box.append(line);
    }
    return box;
  }
  // Where a line starts: under the chord its first word is pinned or placed at (or the chord you clicked, for a new line).
  function positionEditors(){
    for(const ref of refs.editors){
      if(!ref.anchorKey){ref.line.style?.setProperty?.('--start','0px');continue;}
      const chunk=refs.chunks.find(c=>c.chunk.key===ref.anchorKey)?.node,rowBox=ref.row.getBoundingClientRect?.(),box=chunk?.getBoundingClientRect?.();
      const x=rowBox&&box?Math.max(0,box.left-rowBox.left):0;
      ref.line.style?.setProperty?.('--start',x+'px');
      // the chord line lies right on the row's chords, at their height
      const held=ref.kind==='chords'?chunk?.querySelector?.('.chord-line')?.getBoundingClientRect?.():null;
      if(held&&rowBox)ref.line.style?.setProperty?.('--top',(held.top-rowBox.top)+'px');
    }
  }
  // A row's lines of words are typed freely: Tab and Enter only move between its passes (nothing is saved or redrawn while typing),
  // and every changed line is saved together, as one edit, when the row is left. Esc leaves it and drops the changes.
  // a line of words takes the keyboard with the cursor at its end, ready to go on typing
  function focusEnd(node){if(!node)return;node.focus?.();const sel=globalThis.getSelection?.();sel?.selectAllChildren?.(node);sel?.collapseToEnd?.();}
  let typingIn=null,closing=false;                      // the line that has the keyboard; a row being closed (saved)
  const rowLines=g=>refs.editors.filter(r=>r.group===g);
  const changed=ref=>ref.node.textContent.replace(/\s+/g,' ').trim()!==ref.original.trim();
  function wireLane(ref){
    const editor=ref.node;
    editor.onfocus=()=>{typingIn=ref;editing={...editing,focus:ref.id};draft={kind:'lyric',node:editor,dirty:rowLines(ref.group).some(changed),failed:false};notify();};
    editor.oninput=()=>{if(draft)draft.dirty=rowLines(ref.group).some(changed);notify();};
    // Several lines pasted at once (Ctrl+V, or Ctrl+Shift+V for plain text) go one per pass, from this line down, so you see where they
    // land. Lines past the row's last pass wait on its last line and spill into the following rows when the row is saved (commitRow).
    editor.onpaste=e=>{
      const lines=String(e?.clipboardData?.getData?.('text/plain')??'').split(/\r?\n/).map(t=>t.replace(/\s+/g,' ').trim()).filter(Boolean);
      if(lines.length<2)return;                                        // one line: the browser pastes it as usual
      e.preventDefault?.();
      const mine=rowLines(ref.group),slots=mine.slice(mine.indexOf(ref));
      // the first line goes where the cursor is (over a selection); each following pass is replaced by the next line
      const here=slots.length===1?lines.join('\n'):lines[0];          // on the row's last line, everything waits there
      if(!(typeof document!=='undefined'&&document.execCommand?.('insertText',false,here)))editor.append(document.createTextNode?document.createTextNode(here):here);
      for(let k=1;k<slots.length&&k<lines.length;k++)slots[k].node.textContent=k===slots.length-1?lines.slice(k).join('\n'):lines[k];
      editor.oninput();
      focusEnd(slots[Math.min(slots.length,lines.length)-1].node);
    };
    editor.onmousedown=e=>{
      // a new line begins at the chord nearest the click
      if(ref.lane||ref.node.textContent||!finite(e?.clientX))return;
      const mine=refs.chunks.filter(c=>c.group===ref.group&&c.node.getBoundingClientRect);
      let best=null,gap=Infinity;for(const c of mine){const d=Math.abs(c.node.getBoundingClientRect().left-e.clientX);if(d<gap){gap=d;best=c;}}
      if(best){ref.anchorKey=best.chunk.key;positionEditors();}
    };
    editor.onkeydown=e=>{
      // Enter or Tab: the next pass's line (Enter on the last line saves the row and closes it); Shift+Tab: the line before
      if(e.key==='Enter'||e.key==='Tab'){
        e.preventDefault?.();
        const mine=rowLines(ref.group),next=mine[mine.indexOf(ref)+(e.key==='Tab'&&e.shiftKey?-1:1)];
        if(next)focusEnd(next.node);else if(e.key==='Enter')closeRow(ref.group,true);
      }else if(e.key==='Escape'){e.preventDefault?.();closeRow(ref.group,false);}
    };
    // Leaving the row (a click anywhere else) saves it; moving to another of its lines does not. A line removed by a redraw is not left.
    editor.onblur=()=>{
      if(typingIn===ref)typingIn=null;
      if(drawing||closing)return;
      setTimeout(()=>{if(typingIn?.group!==ref.group&&editing?.kind==='words'&&editing.groupId===ref.group.id)closeRow(ref.group,true);},0);
    };
  }
  async function closeRow(g,save){
    if(closing)return;closing=true;
    try{if(save){try{await commitRow(rowLines(g));}catch(e){fail(e);}}}
    finally{closing=false;}
    if(editing?.groupId===g.id)editing=null;typingIn=null;draft=null;
    render();notify();refreshView();
  }
  // Every line of words in the chart, in order (a row with no words offers a new line for each pass): where pasted lines flow to.
  function allLines(){
    const list=[];
    for(const section of model.sections)for(const g of section.groups)for(const item of laneItems(g)){
      const tokens=item.lane?.tokens||[];
      list.push({...item,original:joinWords(tokens),anchorKey:tokens[0]?.chunkKey??null});
    }
    return list;
  }
  // Save every changed line of a row as one edit. Several lines pasted into one line at once flow into the next lines in order, so a
  // whole song can be pasted into the first one. Lines past the end of the song join the last line, so nothing pasted is lost.
  async function commitRow(lines){
    if(saving)return;
    const every=allLines(),texts=new Map();let multiple=false,overflow=0;      // line id -> what it now says; lines joined onto the last
    for(const ref of lines){
      if(texts.get(ref.id)?.pasted||!changed(ref))continue;
      const parts=String(ref.node.textContent).split(/\n+/).map(t=>t.replace(/\s+/g,' ').trim()),filled=parts.filter(Boolean),list=filled.length>1?filled:[filled[0]??''];
      const at=every.findIndex(l=>l.id===ref.id);if(at<0)continue;
      const targets=[{...every[at],anchorKey:ref.anchorKey},...every.slice(at+1)];
      if(list.length>targets.length){overflow+=list.length-targets.length;list.splice(targets.length-1,list.length,list.slice(targets.length-1).join(' '));}
      if(list.length>1)multiple=true;
      list.forEach((text,k)=>texts.set(targets[k].id,{target:targets[k],text,pasted:k>0}));
    }
    // Lines already there go from the last one up: a line emptied of words is removed, which renumbers the lines after it (never the
    // ones before). New lines are added after them, in pass order, each at the end of its section.
    let content=data.content,lost=0;const labels=new Set(),touched=new Set();
    for(const line of [...every.filter(l=>l.lane).reverse(),...every.filter(l=>!l.lane)]){
      const entry=texts.get(line.id);if(!entry)continue;const {target,text}=entry;
      if(target.lane&&text===target.original.trim())continue;
      const key=target.group.sectionId+':'+target.lane?.line;
      if(target.lane&&touched.has(key))throw Error('One lyric line runs across several rows here. Paste fewer lines, or fix it one row at a time.');
      const planned=planPageEdit.laneText({content,music:data.music,model,group:target.group,lane:target.lane,passNumber:target.passNumber,anchorKey:target.anchorKey,text});
      if(planned.conflicts?.length)throw Error(planned.conflicts[0].message);
      if(planned.candidate){content=planned.candidate;lost+=planned.lost||0;labels.add(planned.label);if(target.lane)touched.add(key);}
    }
    if(content===data.content)return;
    const saved=await commitPlain(content,multiple?'Add lyrics':labels.size===1?[...labels][0]:'Edit lyrics');
    if(saved&&overflow)message.textContent=(overflow===1?'One pasted line':overflow+' pasted lines')+' had no line of its own left in the song, so '+(overflow===1?'it was':'they were')+' added to the end of the last line.';
    else if(saved&&lost)message.textContent=lost===1?'One pinned word no longer exists, so its pin was removed. Undo brings it back.':lost+' pinned words no longer exist, so their pins were removed. Undo brings them back.';
  }
  async function placeFlowLine(g,lane){
    if(blocked())return;
    try{
      const pass=g.passes.find(p=>p.number===(lane.passNumber||1))||g.passes[0];
      const next=planPageEdit.placeOnRow({content:data.content,music:data.music,group:g,pass,lane});
      await commitPlain(next,'Place lyric line');
    }catch(e){fail(e);}
  }

  // ======================= Ctrl: split and join sections =======================
  // A section is never empty: a split must fall inside it, and joining removes the boundary instead of leaving a hole.
  let cutTimes=[];
  function cutPoints(){
    if(!model)return [];
    const times=[];
    for(const section of model.sections)section.groups.forEach((g,i)=>{
      if(i>0)times.push(g.start);
      if(g.passCount===1)g.bars.forEach((bar,j)=>{if(j>0&&bar.mapped)times.push(bar.start);});
    });
    return times;
  }
  const canCut=t=>finite(t)&&cutTimes.some(x=>Math.abs(x-t)<1e-6);
  async function splitAt(seconds){
    if(blocked()||!canEdit())return;
    try{
      const section=model.sections.find(s=>seconds>s.start+1e-9&&seconds<s.end-1e-9);
      const address=addressAtSeconds(model.measures,seconds);
      if(!section||!address)throw Error('Choose a bar inside a section to split it.');
      const newId=crypto.randomUUID();
      const result=planSectionEdit(data.content,data.music,{sectionId:section.id,operation:'split',fields:{address:{measure_id:address.measure_id,beat:address.beat},newId,name:'New section'}});
      if(result.conflicts?.length)return fail(Error(result.conflicts[0].message));
      // straight after a split the new section's name is ready to type
      pendingName=newId;
      if(!await commitPlain(result.candidate,'Split section'))pendingName=null;
    }catch(e){pendingName=null;fail(e);}
  }
  // A section shorter than one beat (most often a few milliseconds called "Instrumental" before the first bar) has no bars, so it is never
  // drawn and the strip above a section cannot reach it. The chart says it is there and offers a button that joins it to its neighbor.
  function sliverNotice({section,home,index}){
    const where=index===0?`before “${home.name}”`:`after “${home.name}”`,length=Math.max(.01,section.end-section.start).toFixed(2);
    const note=el('p','chart-notice chart-sliver');
    note.append(el('span','',`There is a section “${section.name}” ${where} that lasts only ${length} s, less than one beat, so it has no bars to show. `));
    const join=el('button','chart-sliver-join',`Join it to “${home.name}”`);join.type='button';
    join.title=`Remove the section “${section.name}” and let “${home.name}” take its ${length} s, so the player and the timeline say “${home.name}” there too. Its chords and lyrics, if any, move to “${home.name}”. Undo takes it back.`;
    join.onclick=()=>absorbSliver(section,home);
    note.append(join);return note;
  }
  async function absorbSliver(section,home){
    if(blocked()||!canEdit())return;
    try{
      const result=planSectionEdit(data.content,data.music,{sectionId:section.id,operation:'absorb'});
      if(result.conflicts?.length)return fail(Error(result.conflicts[0].message));
      await commitPlain(result.candidate,`Join ${section.name} to ${home.name}`);
    }catch(e){fail(e);}
  }
  async function joinWithPrevious(section){
    if(blocked()||!canEdit())return;
    try{
      const result=planSectionEdit(data.content,data.music,{sectionId:section.id,operation:'merge',fields:{direction:'previous',acceptGap:false}});
      if(result.conflicts?.length)return fail(Error(result.conflicts[0].message));
      await commitPlain(result.candidate,'Join sections');
    }catch(e){fail(e);}
  }

  // ======================= Copy a section's lyrics and timing onto its repeat =======================
  // A section with words, and another with the same name (Chorus / Chorus 2), offers to copy its lyrics and where every pinned word sits.
  // How a section is named in the button: by where it sits among the sections of that name, never by an internal number.
  function copyName(from,target){
    const same=copyGroup(data.content,from),order=same.findIndex(s=>s.id===target.id),here=same.findIndex(s=>s.id===from.id),total=same.length;
    const ordinal=n=>n+(['th','st','nd','rd'][(n%100>>3^1&&n%10<4)?n%10:0]||'th');
    const which=total===2?(order>here?'the next ':'the previous '):'the '+ordinal(order+1)+' ';
    return which+target.name;
  }
  // They sit at the end of the section's heading line and only show with the Edit tool or in time; they always keep their room (hidden),
  // so nothing moves when they appear.
  function copyButtons(head,section){
    const box=el('span','sec-copies');
    for(const target of copyTargets(data.content,section.id)){
      const label=copyName(section,target);
      const b=el('button','sec-copy','Copy lyrics to '+label+(String(target.lyrics||'').trim()?' (replaces)':''));b.type='button';
      b.title='Copies these lyrics and their timing onto '+target.name+', bar for bar. '+(String(target.lyrics||'').trim()?'The lyrics already there are replaced. ':'')+'Undo puts it back.';
      b.onclick=async event=>{
        event.stopPropagation?.();
        try{
          const {candidate,dropped}=copySectionLyrics(data.content,data.music,section.id,target.id);
          await commitPlain(candidate,'Copy lyrics to '+target.name);
          if(dropped)message.textContent=dropped+(dropped===1?' timed word was':' timed words were')+' left unpinned: '+target.name+' has no matching place for '+(dropped===1?'it':'them')+'.';
        }catch(e){fail(e);}
      };
      box.append(b);
    }
    // and its chords (rests included), bar for bar and beat for beat, so a chorus fixed once can be fixed everywhere
    for(const target of chordCopyTargets(data.content,section.id)){
      const label=copyName(section,target);
      const b=el('button','sec-copy','Copy chords to '+label+' (replaces)');b.type='button';
      b.title='Copies these chords and rests onto '+target.name+', each on the same bar and beat. The chords already there are replaced. Undo puts them back.';
      b.onclick=async event=>{
        event.stopPropagation?.();
        try{
          const {candidate,dropped}=copySectionChords(data.content,data.music,section.id,target.id);
          await commitPlain(candidate,'Copy chords to '+target.name);
          if(dropped)message.textContent=dropped+(dropped===1?' chord was':' chords were')+' left out: '+target.name+' has no matching place for '+(dropped===1?'it':'them')+'.';
        }catch(e){fail(e);}
      };
      box.append(b);
    }
    if(box.children.length)head.append(box);
  }

  // ======================= Ctrl: section names =======================
  function renameSection(node,section){
    if(blocked()||!canEdit())return;
    node.contentEditable='plaintext-only';let done=false;
    const finish=async save=>{
      if(done)return;done=true;const name=node.textContent.replace(/\s+/g,' ').trim();draft=null;node.contentEditable='false';
      if(!save||!name||name===section.name){node.textContent=section.name;notify();return;}
      try{const result=planSectionEdit(data.content,data.music,{sectionId:section.id,operation:'edit',fields:{name}});
        if(result.conflicts?.length)fail(Error(result.conflicts[0].message));else await commitPlain(result.candidate,'Edit section');}
      catch(e){fail(e);}
      render();
    };
    node.onfocus=()=>{draft={kind:'section',node,dirty:false,failed:false};done=false;};
    node.oninput=()=>{if(draft?.node===node)draft.dirty=true;notify();};
    node.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault?.();finish(true);}else if(e.key==='Escape'){e.preventDefault?.();finish(false);}};
    node.onblur=()=>finish(true);
    node.focus?.();globalThis.getSelection?.()?.selectAllChildren?.(node);
  }

  // ======================= public API =======================
  const api={
    getMode:()=>mode,getScope:()=>scope,getSnap:()=>snapping?autoSnap(zoom):'free',isSnapping:()=>snapping,
    getTool:()=>tool,
    getKeys:()=>({...held}),
    // play, edit, timing, slice, repeats or cue (the rail, V E T S X Q, Esc for play). Refused while a line is being typed or saved.
    setTool(next){
      if(!CHART_TOOLS.includes(next)||next===tool||locked(next))return tool;
      if(blocked())return tool;
      const was=tool;tool=next;fixing.a=fixing.b=null;repeatPick=null;foldGroup=null;
      // the Edit tool also shows the bars just past the end, and Slice and Repeats change what words and bars do: those redraw
      const redraw=mode!=='timing'&&[was,tool].some(t=>['edit','slice','repeats'].includes(t));
      if((tool==='timing')===(mode==='timing'))keepPlace(redraw?render:paintActs);   // the Edit tool also shows the bars just past the end      // the same view: only the Edit tool's word lines come and go
      refreshView();renderTools();handlers.onToolChange?.(tool);return tool;
    },
    // The rail and its note are shared with the lead sheet: take them back when the chart is shown again.
    showTools(){if(data&&dock.dataset?.owner!=='chart')renderTools();},
    // nav: the chart as written; timing: drawn true to time (the Timing tool). Printing asks for the chart as written.
    /** A show's controls opened or closed: put down a tool it doesn't offer, and draw the rail again. */
    refreshTools(){if(locked(tool)){if(mode==='timing')api.setMode('nav');api.setTool('play');}else renderTools();},
    setMode(next){
      if(next==='timing')api.setTool('timing');else if(next==='nav'&&tool==='timing')api.setTool('play');
      return mode;
    },
    // V, E, T, S, X and Q pick a tool; Esc drops a half-picked repeat, then puts the tool down. Returns true when the key was used.
    handleKey(event){
      const pick=!event.ctrlKey&&!event.metaKey&&!event.altKey&&!event.shiftKey&&String(event.key).length===1&&CHART_FOR_KEY[String(event.key).toUpperCase()];
      if(pick){api.setTool(pick);return true;}
      if(event.key!=='Escape')return false;
      if(fixing.a||foldGroup||repeatPick){fixing.a=fixing.b=null;foldGroup=null;repeatPick=null;paintActs();keepPlace(render);handlers.onToolChange?.(tool);return true;}
      if(tool!=='play'){api.setTool('play');return true;}
      return false;
    },
    getWordView:()=>wordView,
    setWordView(next){if(!['line','true'].includes(next)||next===wordView)return;wordView=next;if(data)render();handlers.onWordViewChange?.(wordView);},
    setScope(next){if(['occurrence','all-matching'].includes(next))scope=next;handlers.onScopeChange?.(scope);},
    hasRepeats:()=>!!model?.sections.some(s=>s.groups.some(g=>g.passCount>1)),
    // the magnet: on snaps to a grid that follows the zoom, off places words and chords exactly where they are dropped
    setSnapping(on){snapping=!!on;if(mode==='timing')keepPlace(render);handlers.onTimingChange?.({snap:api.getSnap(),zoom});},
    getZoom:()=>zoom,
    // any zoom between the smallest and largest level (the bar under the desk and Ctrl+wheel share it, see desk-bars.js)
    setZoom(next){const z=finite(next)?Math.max(ZOOM_LEVELS[0],Math.min(ZOOM_LEVELS.at(-1),Math.round(next*100)/100)):zoom;if(z===zoom)return zoom;zoom=z;if(mode==='timing')keepPlace(render);handlers.onTimingChange?.({snap:api.getSnap(),zoom});return zoom;},
    zoomBy(direction){return api.setZoom(stepZoom(zoom,direction));},
    getProjection:()=>model?.projection||null,getModel:()=>model,
    getSelectedSeconds:()=>null,
    hasDraft:()=>!!draft?.dirty,hasPendingSave:()=>saving||!!draft?.dirty,canNavigate:()=>!blocked(),
    updatePlayback,
    update(value){
      if(draft?.node&&draft.node.isConnected===false)draft=null;          // a line that is no longer on the page is not being typed in
      const nextKey=JSON.stringify([value.documentId,value.revision,value.content,value.music,!!value.suggest,value.onsets?.length||0,value.onsets?.[0],value.melody?.length||0,value.key||null,value.waveform?.run??null,value.waveform?.duration??null,handlers.planNotes?.()||null,spellingSignature()]);   // ...and a pitch or spelling change   // the playing arrangement's notes redraw it too
      if(data?.documentId!==value.documentId){if(draft?.dirty)return;key=null;editing=null;fixing.a=fixing.b=null;foldGroup=null;for(const k of Object.keys(targetPass))delete targetPass[k];for(const k of Object.keys(seekPass))delete seekPass[k];}
      data=value;
      if(nextKey!==key&&!draft&&!saving){key=nextKey;render();}else updatePlayback(value.transport);
    },
    dispose(){
      doc?.removeEventListener?.('keydown',keyDown,true);doc?.removeEventListener?.('keyup',keyUp,true);doc?.removeEventListener?.('pointerdown',onPointer,true);
      if(typeof window!=='undefined')window.removeEventListener?.('blur',allUp);
      root.replaceChildren();
    },
  };
  return api;
}

// Where a new chord goes when a chord is split: the beat nearest the middle of the chord's span, so it is split in two.
export function splitTime(chord,music){
  const measures=music?.measures||[],beats=measures.flatMap(m=>m.beats).filter(t=>t>chord.start+1e-6&&t<chord.end-1e-6);
  const mid=(chord.start+chord.end)/2;
  if(beats.length){let best=beats[0];for(const t of beats)if(Math.abs(t-mid)<Math.abs(best-mid))best=t;return best;}
  if(chord.end-chord.start>.5)return +(mid).toFixed(3);
  throw Error('This chord is too short to split. Make it longer first.');
}
