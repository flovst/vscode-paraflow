import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { build } from 'esbuild';
let w, core, EditorView, cases = 0;
const script=await fs.readFile('dist/editor-core.js','utf8')+'\nParaFlowEditor;';
const inspector=await build({stdin:{contents:"export { EditorView } from '@codemirror/view';",resolveDir:process.cwd()},bundle:true,format:'iife',globalName:'Inspector',write:false});
// Each mount adds style modules to its document. Release them in batches
// while still giving every keyboard scenario a fresh editor and history.
async function resetWindow() {
 await w?.happyDOM.close();
 w = new Window({url:'https://paraflow.test/',settings:{enableJavaScriptEvaluation:true,disableCSSFileLoading:true}});
 w.document.body.innerHTML='<div id="editor"></div>';
 w.document.body.dataset.resourceBase='https://paraflow.test/';
 core=w.eval(script);
 ({EditorView}=w.eval(inspector.outputFiles[0].text+'\nInspector;'));
}
const errors=[];
function mount(source){
 let text=source,revision=0;const listeners=new Set();
 const session={snapshot:()=>({text,editorText:text,revision,lineSeparator:'\n',editingEnabled:true}),subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},assertCanApply(){},requestAutomaticSave:async()=> 'disabled',apply(changes){for(const c of [...changes].reverse())text=text.slice(0,c.from)+c.insert+text.slice(c.to);revision++;for(const fn of listeners)fn(session.snapshot());}};
 const binding=core.mount('live',w.document.querySelector('#editor'),session,e=>errors.push(String(e)),()=>{});
 const publish=source=>{text=source;revision++;for(const listener of listeners)listener(session.snapshot());};
 return {binding,session,publish,view:EditorView.findFromDOM(w.document.querySelector('.cm-editor'))};
}

function key(view,key,shiftKey=false,ctrlKey=false){const codes={Enter:13,Tab:9,Backspace:8,Delete:46,Home:36,End:35,ArrowLeft:37,ArrowRight:39,ArrowUp:38,ArrowDown:40};view.contentDOM.dispatchEvent(new w.KeyboardEvent('keydown',{key,code:key,keyCode:codes[key]??0,shiftKey,ctrlKey,bubbles:true,cancelable:true}));}
async function setup(marked) {
 if (cases++ % 20 === 0) await resetWindow();
 const at=marked.indexOf('|');
 assert.ok(at>=0);
 const source=marked.replace('|',''), result=mount(source);
 await new Promise(resolve=>setImmediate(resolve));
 result.view.dispatch({selection:{anchor:at}});
 result.view.focus();
 return {...result,source};
}
// A separator is structural in Live Preview, even when its next row belongs to a list.
for (const title of ['普通引用', '[!note] 提示\n> Callout 正文']) {
 const marked = '## 标题|\n\n> '+title+'\n>\n> - 第一项\n> - 第二项';
 const {binding,view,session,source}=await setup(marked);
 for (const gap of [source.indexOf('\n\n')+1, source.indexOf('\n>\n')+2]) {
   view.dispatch({selection:{anchor:gap}});
   assert.ok(view.state.selection.main.head > gap, marked+' skip forward');
   view.dispatch({selection:{anchor:gap}});
   assert.ok(view.state.selection.main.head < gap, marked+' skip backward');
 }
 assert.equal(session.snapshot().text,source);
 binding.destroy();
}
// A Tab after body text does not move a list item. Each tab owns its width.
for(const marked of ['正文|', '> 引用|', '- A\n- B|', '- A\n  - B\n  - C|', '- [ ] A\n- [x] B|',
 '> [!note] 提示\n> - 第一个列表项\n> - 另一个列表项|', '- A\n- B|C']) {
 const {binding,view,session}=await setup(marked);
 for(let i=1;i<=2;i++){
  key(view,'Tab');
  assert.equal(session.snapshot().text,marked.replace('|','\t'.repeat(i)),marked);
  assert.equal(view.contentDOM.querySelectorAll('.paraflow-fixed-tab').length,i,marked+' fixed width');
 }
 binding.destroy();
}
for (const [before,suffix] of [['之前','+'],['之前','-'],['![图](img.png)','+'],
 ['<details><summary>A</summary>B</details>','+'],['~~~js\nlet x\n~~~','+']]) {
 const {binding,view,source}=await setup('Intro\n\n'+before+'\n\n> [!note]'+suffix+' |标题\n> 详细内容');
 key(view,'ArrowLeft');
 const head=view.state.selection.main.head;
 assert.ok(head<=source.indexOf('\n\n>'),before+' left skips the whole callout prefix: '+head);
 if (before==='之前') {
  assert.equal(head,9);
  key(view,'ArrowRight');
  assert.equal(view.state.selection.main.head,source.indexOf('标题'),'Right lands at the title');
 }
 assert.equal(view.contentDOM.querySelector('.paraflow-callout-controls')?.contentEditable,'false');
 binding.destroy();
}
const vectors=[
 ['continue bullet','- one|','Enter',false,'- one\n- |'],
 ['split bullet','- on|e','Enter',false,'- on\n- |e'],
 ['continue ordered','1. one|','Enter',false,'1. one\n2. |'],
 ['continue checked task','- [x] one|','Enter',false,'- [x] one\n- [ ] |'],
 ['soft break','- on|e','Enter',true,'- on\n  |e'],
 ['indent item','- first\n- |second','Tab',false,'- first\n  - |second'],
 ['outdent nested','- first\n  - |second','Tab',true,'- first\n- |second'],
 ['backspace nested','- first\n  - |second','Backspace',false,'- first\n  \n  |second'],
 ['delete char','- o|ne','Delete',false,'- o|e'],
 ['backspace char','- on|e','Backspace',false,'- o|e'],
 ['remove heading inside callout','> [!note] A\n> ## |Item','Backspace',false,'> [!note] A\n> |Item'],
 ['continue nested callout','> [!note] A\n> > [!tip] B\n> > ## Item|','Enter',false,'> [!note] A\n> > [!tip] B\n> > ## Item\n> > |'],
];
for(const [name,before,k,shift,expected] of vectors){const {binding,view,session}=await setup(before);key(view,k,shift);const actual=session.snapshot().text;assert.equal(actual,expected.replace('|',''),name+' source');assert.equal(view.state.selection.main.head,expected.indexOf('|'),name+' caret');binding.destroy();}
// List exit boundaries and indentation round trips.
async function exitCase(before, expected, command, rows = 1) {
 const {binding,view,session}=await setup(before);
 key(view,command,command==='Tab');
 const name=command+' '+JSON.stringify(before);
 assert.equal(session.snapshot().text,expected.replace('|',''),name);
 const at=expected.indexOf('|');
 assert.equal(view.state.selection.main.head,at,name+' caret');
 binding.setMode('source');binding.setMode('live');
 assert.equal(view.state.selection.main.head,at,name+' mode roundtrip');
 assert.equal(view.contentDOM.querySelectorAll('.paraflow-paragraph-editable').length,rows,name+' paragraphs');
 view.dispatch(view.state.replaceSelection('文'));
 assert.equal(session.snapshot().text,expected.replace('|','文'),name+' input');
 binding.destroy();
}
for(const command of ['Enter','Backspace','Tab']){
 for(const count of [1,2,3,4,5]){
  const left='\n'.repeat(Math.max(2,count-count%2));
  const right=count>2 && count%2 ? '\n\n\n' : '\n\n';
  await exitCase('## Heading'+'\n'.repeat(count)+'+ |\n+ next','## Heading'+left+'|'+right+'+ next',command,left.length/2);
 }
 for(const [block,marker] of [['> Quote','+'],['> Quote','*'],['> Quote','-'],['Text','-']]){
  await exitCase(block+'\n'+marker+' |\n'+marker+' next',block+'\n\n|\n\n'+marker+' next',command);
 }
}
await exitCase('## Heading\n+ |\n  + child','## Heading\n\n|\n\n+ child','Tab');
await exitCase('+ before\n+ |\n  + child','+ before\n\n|\n\n+ child','Tab');
await exitCase('## Heading\n\n\n+ |\n  + child','## Heading\n\n|\n\n\n+ child','Tab');
for(const command of ['Enter','Backspace','Tab']){
 for(const [before,after] of [
  ['0. |\n1. beta\n2. more','0. beta\n1. more'],
  ['1. |\n2. beta\n3. more','1. beta\n2. more'],
  ['1. |\n1. beta\n1. more','1. beta\n2. more'],
  ['8. |\n9. beta\n10. more\n    - child','8. beta\n9. more\n   - child'],
  ['1. [ ] |\n2. [x] beta','1. [x] beta'],
 ])await exitCase(before,'|\n\n'+after,command,0);
}
function containerText(text,container){
 if(container==='plain')return text;
 const title=container==='callout'?'> [!note] Lists\n':'';
 return title+text.split('\n').map(line=>'> '+line).join('\n');
}
// Renumbering changes several separated regions. A single bounding diff
// maps the caret into the last changed marker rather than the first row.
for(const marked of ['8. |\n9. beta\n10. more','1. [ ] |\n2. [x] beta']){
 const {view,session,binding,publish,source}=await setup(marked);
 key(view,'Backspace');
 const after=session.snapshot().text;
 publish(source);
 binding.restoreEditingSelection({anchor:source.length,head:source.length},{before:after});
 assert.equal(view.state.selection.main.head,marked.indexOf('|'));
 publish(after);
 binding.restoreEditingSelection({anchor:after.length,head:after.length},{before:source});
 assert.equal(view.state.selection.main.head,0);
 view.dispatch(view.state.replaceSelection('文'));
 assert.equal(session.snapshot().text,'文'+after);
 binding.destroy();
}
function replayListExit({view,binding,publish,source},before,after,at){
 view.dispatch({selection:{anchor:at}});
 assert.equal(view.state.selection.main.head,at,before+' selection correction');
 // Deliberately pass a coarse native offset to exercise the saved caret.
 publish(source);
 binding.restoreEditingSelection({anchor:source.length,head:source.length},{before:after});
 assert.equal(view.state.selection.main.head,before.indexOf('|'),before+' undo');
 publish(after);
 binding.restoreEditingSelection({anchor:after.length,head:after.length},{before:source});
 assert.equal(view.state.selection.main.head,at,before+' redo');
}
for(const container of ['plain','quote','callout']){
 for(const nested of [true,false])for(const gap of ['\n','\n\n'])for(const replay of [false,true]){
  const prefix=nested?'  ':'';
  const code=(nested?'- parent\n\n':'')+prefix+'~~~\n'+prefix+'code\n'+prefix+'~~~';
  const before=containerText(code+gap+prefix+'- |\n'+prefix+'- beta',container);
  const editor=await setup(before);
  const {view,session,binding}=editor;
  key(view,'Backspace');
  assert.equal(session.snapshot().revision,1,before);
  const after=session.snapshot().text, at=view.state.selection.main.head;
  if(replay)replayListExit(editor,before,after,at);
  view.dispatch(view.state.replaceSelection('8'));
  const actual=session.snapshot().text;
  assert.equal(actual,after.slice(0,at)+'8'+after.slice(at),before+' first input');
  assert.ok(actual.startsWith(containerText(code,container)),actual);
  assert.match(actual,/\n[ >]*8\n/,actual);
  assert.ok(actual.endsWith(prefix+'- beta'),actual);
  binding.destroy();
 }
}
// Undo rebases inverse effects onto a shorter document at EOF. A following
// block must not steal the exit caret when Live replays its selection.
for(const suffix of ['','\n','\n\ntext','\n\n> quote','\n\n~~~\nbody\n~~~','\n# H']){
 const before='~~~\ncode\n~~~\n- |'+suffix;
 const editor=await setup(before);
 const {view,session,binding}=editor;
 key(view,'Backspace');
 const after='~~~\ncode\n~~~\n'+suffix;
 assert.equal(session.snapshot().text,after,before);
 const at=before.indexOf('- |');
 assert.equal(view.state.selection.main.head,at,before);
 replayListExit(editor,before,after,at);
 view.dispatch(view.state.replaceSelection('文'));
 assert.equal(session.snapshot().text,before.replace('- |','文'),before+' first input');
 binding.destroy();
}
// A reopened document no longer has the exit effects from the original edit.
{
 const {view,binding,source}=await setup('~~~\ncode|\n~~~\n\n\n\n- beta');
 key(view,'ArrowRight');
 assert.equal(view.state.selection.main.head,source.indexOf('- beta')-2);
 key(view,'ArrowLeft');
 assert.equal(view.state.selection.main.head,source.indexOf('code')+4);
 binding.destroy();
}
// The first list row can extend past CodeMirror's initial 3,000-character window.
{
 const heading='## '+'x'.repeat(2994);
 const {view,session,binding}=mount(heading+'\n\n\n\n+ \n+ after');
 view.dispatch({selection:{anchor:heading.length+6}});view.focus();
 key(view,'Backspace');
 assert.equal(session.snapshot().text,heading+'\n\n\n\n\n\n+ after');
 assert.equal(view.state.selection.main.head,heading.length+4);
 assert.equal(session.snapshot().revision,1);binding.destroy();
}
for(const task of ['','[ ] ','[x] ']){
 const parent='8. eight\n9. nine\n10. root\n    1. '+task+'parent\n';
 const {view,session,binding,source}=await setup(parent+'    2. '+task+'|target\n11. following');
 key(view,'Tab');
 assert.equal(session.snapshot().text,parent+'       1. '+task+'target\n11. following');
 assert.deepEqual([...view.contentDOM.querySelectorAll('.paraflow-list-marker')].map(e=>e.textContent),['8.','9.','10.','1.','1.','11.']);
 key(view,'Tab',true);
 assert.equal(session.snapshot().text,source);assert.equal(session.snapshot().revision,2);
 assert.equal(view.state.selection.main.head,source.indexOf('target'));
 binding.destroy();
}
// The same Markdown after an exit can contain authored gaps on either side.
// Only synthetic separators fold, and only those disappear on a second Backspace.
for(const container of ['plain','quote','callout']){
 for(const [prefix,marker,tail,command] of [
  ['- a','- ','- [ ] b','Backspace'],
  ['- a','- ','# Heading','Backspace'],
  ['- parent\n  - a','  - ','  - b','Enter'],
  ['- parent\n  - a','  - ','  - b','Backspace'],
 ])for(const [above,below] of [[0,0],[0,1],[1,0],[1,1]]){
  const before=containerText(prefix+'\n'.repeat(above+1)+marker+'|'+'\n'.repeat(below+1)+tail,container);
  const {view,session,binding}=await setup(before);
  key(view,command);
  const checkSpacing=()=>{
   const row=view.contentDOM.querySelector('.paraflow-list-marker-exit');
   assert.ok(row,before);
   assert.equal(row.previousElementSibling.classList.contains('paraflow-list-marker-exit-gap'),!above,before);
   if(!tail.startsWith('#'))
    assert.equal(row.nextElementSibling.classList.contains('paraflow-list-marker-exit-gap'),!below,before);
  };
  checkSpacing();
  const empty=session.snapshot().text;
  view.dispatch(view.state.replaceSelection('X'));
  checkSpacing();
  key(view,'Backspace');checkSpacing();
  assert.equal(session.snapshot().text,empty,before);
  key(view,'Backspace');
  assert.equal(session.snapshot().text,containerText(prefix+'\n'.repeat(above+below+1)+tail,container),before);
  assert.equal(session.snapshot().revision,4,before);
  binding.destroy();
 }
 // The host sends only Markdown snapshots, even when the new blank rows
 // must keep different spacing depending on how the exit was created.
 for (const gap of ['\n', '\n\n']) {
  const before=containerText('- a\n- |'+gap+'- b',container);
  const {view,session,binding,publish,source}=await setup(before);
  key(view,'Backspace');
  const after=session.snapshot().text, at=view.state.selection.main.head;
  publish(source);
  binding.restoreEditingSelection({anchor:before.indexOf('|'),head:before.indexOf('|')},{before:after});
  publish(after);
  binding.restoreEditingSelection({anchor:at,head:at},{before:source});
  assert.ok(view.contentDOM.querySelector('.paraflow-list-marker-exit'),'restore exit after native redo');
  key(view,'Backspace');
  assert.equal(session.snapshot().text,containerText('- a'+gap+'- b',container));
  binding.destroy();
 }
 const {view,session,binding}=await setup(containerText('- a\n- |\n- \n- b',container));
 key(view,'Backspace');
 view.dispatch({selection:{anchor:session.snapshot().text.indexOf('- \n')+2}});
 key(view,'Backspace');
 assert.equal(view.contentDOM.querySelectorAll('.paraflow-list-marker-exit-gap').length,3);
 key(view,'Backspace');
 assert.equal(view.contentDOM.querySelectorAll('.paraflow-list-marker-exit-gap').length,2);
 key(view,'Backspace');
 assert.equal(session.snapshot().text,containerText('- a\n- b',container));
 binding.destroy();
}
// Pasting another paragraph on one side leaves the new blank row editable.
for(const side of ['before','after']){
 const {view,binding}=await setup('- parent\n  - a\n  - |\n  - b');
 key(view,'Enter');
 const line=view.state.doc.lineAt(view.state.selection.main.head);
 const from=side==='before'?line.from-1:view.state.doc.line(line.number+1).from;
 view.dispatch({changes:{from,insert:'\n\n\n'},userEvent:'input.paste'});
 assert.equal(view.contentDOM.querySelectorAll('.paraflow-list-blank-editable').length,1,side);
 assert.equal(view.contentDOM.querySelectorAll('.paraflow-list-blank-gap-head').length,2,side);
 assert.equal(view.contentDOM.querySelectorAll('.paraflow-list-marker-exit-gap').length,1,side);
 binding.destroy();
}
{
 const {view,binding,session}=await setup('+ root\n  + level 2\n    + level 3\n  + |\n  + next\n\nend');
 key(view,'Tab',true);key(view,'Tab',true);
 assert.equal(session.snapshot().text,'+ root\n  + level 2\n    + level 3\n\n\n\n+ next\n\nend');
 assert.equal(view.state.selection.main.head,'+ root\n  + level 2\n    + level 3\n\n'.length);
 binding.destroy();
}
// The first display block survives a host rewrite of its opening dollar.
{
 const {view,binding,session,source}=await setup('$$\nx\n$$\n\n## Heading|\n\n$$\ny\n$$');
 view.dispatch({changes:{from:0,to:1,insert:'$'},selection:{anchor:3},userEvent:'set'});
 view.dispatch({selection:{anchor:source.indexOf('Heading')}});
 assert.equal(view.contentDOM.querySelectorAll('.katex').length,2);
 assert.equal(session.snapshot().text,source);
 binding.destroy();
}
// A selection spanning list boundaries must use the same source transaction.
for(const k of ['Backspace','Delete']) {
 const {binding,view,session}=await setup('- al|pha\n- beta');
 view.dispatch({selection:{anchor:4,head:12}});key(view,k);
 assert.equal(session.snapshot().text,'- alta','cross-item '+k);
 assert.equal(view.state.selection.main.head,4);binding.destroy();
}
{
 const {binding,view,session,source}=await setup('- first\n- |second\n  - child\n- third');
 view.dispatch({selection:{anchor:10,head:source.length}});
 key(view,'Tab');assert.equal(session.snapshot().text,'- first\n  - second\n    - child\n  - third','selection indent preserves relative depths');
 key(view,'Tab',true);assert.equal(session.snapshot().text,source,'selection outdent restores subtree');
 binding.destroy();
}
// The reported nested-list -> empty root item -> task sequence must expose
// exactly one editable paragraph, with its serialized edges kept as gaps.
for(const tail of ['- [ ] task','- next','1. ordered']){
 const {binding,view,session}=await setup('- first\n- test\n  - adsa\n- |\n'+tail);
 key(view,'Enter'); const expected='- first\n- test\n  - adsa'+(tail.startsWith('1.')?'\n\n\n':'\n\n\n\n')+tail;
 assert.equal(session.snapshot().text,expected,'exit serialization');
 const middle=expected.indexOf('\n\n\n')+2;assert.equal(view.state.selection.main.head,middle);
 assert.equal(w.document.querySelectorAll('.paraflow-paragraph-editable').length,1,'one editable exit paragraph');
 for(const gap of [middle-1,...(tail.startsWith('1.')?[]:[middle+1])]){view.dispatch({selection:{anchor:gap}});assert.notEqual(view.state.selection.main.head,gap,'layout edge rejects caret');}
 for(const gap of [middle-1,...(tail.startsWith('1.')?[]:[middle+1])]) {
  view.dispatch({selection:{anchor:expected.length,head:expected.length}});
  view.dispatch({selection:{anchor:expected.length,head:gap},userEvent:'select.extend'});
  assert.equal(view.state.selection.main.anchor,expected.length,'expansion retains anchor');
  assert.notEqual(view.state.selection.main.head,gap,'expansion skips layout edge');
 }
 view.dispatch({selection:{anchor:middle}});binding.setMode('source');binding.setMode('live');assert.equal(view.state.selection.main.head,middle,'mode roundtrip preserves exit');
 assert.equal(session.snapshot().text,expected);binding.destroy();
}
// Home/End and Shift expansion use mounted key routing; no pointer geometry is faked.
for(const marker of ['- ','1. ','- [ ] ','  - ']){
 const {binding,view,session,source}=await setup(marker+'ab|cd');
 key(view,'Home');assert.equal(view.state.selection.main.head,marker.length);
 // End and vertical movement require browser layout; covered in desktop acceptance.
 view.dispatch({selection:{anchor:source.length}});
 key(view,'Home',true);assert.equal(view.state.selection.main.anchor,source.length);assert.equal(view.state.selection.main.head,marker.length);
 key(view,'ArrowRight');key(view,'ArrowLeft',true);assert.equal(view.state.selection.main.anchor,source.length);assert.equal(view.state.selection.main.head,source.length-1);
 assert.equal(session.snapshot().text,source);binding.destroy();
}
assert.deepEqual(errors,[]);await w.happyDOM.close();console.log('List keyboard matrix passed: Enter/Shift+Enter, Tab/Shift+Tab, Backspace/Delete, Home, Shift navigation, mixed-list exit and source roundtrip.');
