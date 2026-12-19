import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { build } from 'esbuild';
const w=new Window({url:'https://paraflow.test/',settings:{enableJavaScriptEvaluation:true,disableCSSFileLoading:true}});
w.document.body.innerHTML='<div id="editor"></div>';w.document.body.dataset.resourceBase='https://paraflow.test/';
const core=w.eval(await fs.readFile('dist/editor-core.js','utf8')+'\nParaFlowEditor;');
const bundle=await build({entryPoints:['src/webview/view-modes.ts'],bundle:true,format:'iife',globalName:'Modes',write:false});
const {ModeViews}=w.eval(bundle.outputFiles[0].text+'\nModes;');
let mode='LivePreview', text='# Title\n\nBody **bold**\n\n- [ ] Task\n\n```js\nconst x = 1;\n```\n',revision=0;
const errors=[],commands=[],listeners=new Set();
const session={snapshot:()=>({text,editorText:text,revision,lineSeparator:'\n',editingEnabled:mode!=='ReadingView'}),subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},assertCanApply(){assert.notEqual(mode,'ReadingView');},requestAutomaticSave:async()=> 'disabled',apply(changes){for(const c of [...changes].reverse())text=text.slice(0,c.from)+c.insert+text.slice(c.to);revision++;listeners.forEach(fn=>fn(session.snapshot()));}};
const views=new ModeViews(w.document.querySelector('#editor'),core,session,e=>errors.push(String(e)),c=>commands.push(c),()=>{},()=>{});
let binding=views.show(mode);await new Promise(r=>setTimeout(r,80));
const cm=w.document.querySelector('.cm-editor'),original=text;
binding.restoreViewState({selection:{anchor:10,head:12}});
async function change(next){await binding.prepareToLeave();const view=binding.viewState();mode=next;listeners.forEach(fn=>fn(session.snapshot()));binding=views.show(mode,view);await binding.focus();}
await change('SourceMode');assert.equal(w.document.querySelector('.cm-editor'),cm);assert.equal(cm.querySelector('.cm-content').dataset.paraflowEditorMode,'source');
assert.deepEqual({...binding.viewState().selection},{anchor:10,head:12});
await change('LivePreview');assert.equal(w.document.querySelector('.cm-editor'),cm);
await change('ReadingView');const article=w.document.querySelector('article');assert.ok(article.textContent.includes('Title'));
assert.equal(binding.applyEdit({from:0,to:0,insert:'BAD'},binding.revision()),false);
await change('SourceMode');assert.equal(w.document.querySelector('.cm-editor'),cm);
assert.equal(binding.applyEdit({from:text.length,to:text.length,insert:'SOURCE UPDATE'},binding.revision()),true);
assert.ok(!article.textContent.includes('SOURCE UPDATE'),'hidden Reading defers rendering');
await change('ReadingView');assert.equal(w.document.querySelector('article'),article);assert.ok(article.textContent.includes('SOURCE UPDATE'));
const firstChild=article.firstElementChild;
await change('LivePreview');await change('ReadingView');assert.equal(article.firstElementChild,firstChild,'unchanged Reading reuses rendered nodes');
await change('SourceMode');const surface=cm.querySelector('.cm-content');
for(const [key,action] of [['z','undo'],['y','redo'],['s','save']]){commands.length=0;surface.dispatchEvent(new w.KeyboardEvent('keydown',{key,ctrlKey:true,bubbles:true,cancelable:true}));assert.deepEqual(commands,[action]);}
assert.equal(text,original+'SOURCE UPDATE');assert.deepEqual(errors,[]);views.destroy();assert.equal(listeners.size,0);

// Position preservation audit across all 6 mode-switch paths (top-of-doc with frontmatter/padding, mid-doc scrollAnchor offset, and active selection):
text='---\ntitle: Showcase\ntags:\n  - paraflow\n---\n\n# Top Heading\n\nIntro paragraph.\n\n' + Array.from({length:30},(_,i)=>`## Section ${i}\n\nParagraph body ${i} with **bold** text.\n\n`).join('');
revision++;mode='LivePreview';
const views2=new ModeViews(w.document.querySelector('#editor'),core,session,e=>errors.push(String(e)),c=>commands.push(c),()=>{},()=>{});
let b2=views2.show(mode);await new Promise(r=>setTimeout(r,80));
let lastEditing;
async function switchLikeHost(next){
  await b2.prepareToLeave();
  const view=b2.viewState();
  const wasReading=mode==='ReadingView';
  if(!wasReading)lastEditing=view;
  mode=next;
  listeners.forEach(fn=>fn(session.snapshot()));
  b2=views2.show(mode,wasReading&&next!=='ReadingView'&&view&&lastEditing?{...view,selection:lastEditing.selection}:view);
  await b2.focus();
  await new Promise(r=>setTimeout(r,30));
}
const scroller=w.document.querySelector('.cm-scroller');
Object.defineProperty(scroller,'clientHeight',{value:400,configurable:true});
// 1. At document top (scrollTop === 0) with frontmatter + 36px top padding, all 6 transitions must keep scrollTop === 0 and selection intact:
const introSel={anchor:text.indexOf('Intro'),head:text.indexOf('Intro')+5};
b2.restoreViewState({selection:introSel,scrollTop:0,scrollLeft:0});
await b2.focus();await new Promise(r=>setTimeout(r,30));
assert.equal(scroller.scrollTop,0);
for(const next of ['ReadingView','SourceMode','LivePreview','SourceMode','ReadingView','LivePreview']){
  await switchLikeHost(next);
  const currentScroller=next==='ReadingView'?w.document.querySelector('.paraflow-reading'):scroller;
  assert.equal(currentScroller.scrollTop,0,`top-of-doc scrollTop stays 0 on switch to ${next}`);
  assert.equal(b2.viewState().scrollTop,0,`viewState().scrollTop stays 0 in ${next}`);
  if(next!=='ReadingView')assert.deepEqual({...b2.viewState().selection},introSel,`selection preserved in ${next}`);
}
// 2. Mid-document scroll (scrollTop > 0 with non-zero scrollAnchor.offset) + scrolling back to 0 inside ReadingView:
const midPos=text.indexOf('## Section 12');
const midSel={anchor:midPos+3,head:midPos+13};
b2.restoreViewState({selection:midSel,scrollTop:520,scrollLeft:0,scrollAnchor:{position:midPos,offset:48}});
await b2.focus();
// Before async layout clears pendingScroll in headless happy-dom, verify scrollAnchor.offset is preserved across modes:
b2.restoreViewState({selection:midSel,scrollTop:520,scrollLeft:0,scrollAnchor:{position:midPos,offset:48}});
assert.deepEqual({...b2.viewState().scrollAnchor},{position:midPos,offset:48},'core-entry preserves nonzero scrollAnchor.offset');
await b2.prepareToLeave();
const lpMidView=b2.viewState();
mode='SourceMode';listeners.forEach(fn=>fn(session.snapshot()));b2=views2.show(mode,lpMidView);
assert.deepEqual({...b2.viewState().scrollAnchor},{position:midPos,offset:48},'LivePreview -> SourceMode preserves nonzero scrollAnchor.offset');
await switchLikeHost('ReadingView');
const readingRoot=w.document.querySelector('.paraflow-reading');
assert.equal(readingRoot.scrollTop,520,'ReadingView receives mid-doc scroll');
assert.deepEqual({...b2.viewState().scrollAnchor},{position:midPos,offset:48},'ReadingView retains scrollAnchor across visit');
await switchLikeHost('SourceMode');
assert.deepEqual({...b2.viewState().selection},midSel,'ReadingView -> SourceMode restores editing selection');
// Scroll ReadingView back to very top (scrollTop = 0) and confirm returning to LivePreview stays at 0 rather than stale lastEditing.scrollTop:
b2.restoreViewState({scrollTop:520,scrollAnchor:{position:midPos,offset:48}});
await switchLikeHost('ReadingView');
readingRoot.scrollTop=0;
readingRoot.dispatchEvent(new w.Event('wheel'));
await switchLikeHost('LivePreview');
assert.equal(scroller.scrollTop,0,'scrolling ReadingView to top returns to scrollTop=0 in LivePreview');
assert.deepEqual({...b2.viewState().selection},midSel,'editing selection still preserved after scrolling ReadingView to top');
assert.deepEqual(errors,[]);views2.destroy();assert.equal(listeners.size,0);await w.happyDOM.close();
console.log('Internal modes passed: same CM/Webview surface, 6-path top/mid scroll & selection preservation, source edits/history routing, read-only, deferred Reading render/cache, cleanup.');
