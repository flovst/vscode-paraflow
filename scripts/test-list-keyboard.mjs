import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { build } from 'esbuild';
const w = new Window({url:'https://paraflow.test/',settings:{enableJavaScriptEvaluation:true,disableCSSFileLoading:true}});
w.document.body.innerHTML='<div id="editor"></div>';w.document.body.dataset.resourceBase='https://paraflow.test/';
const core=w.eval(await fs.readFile('dist/editor-core.js','utf8')+'\nParaFlowEditor;');
const inspector=await build({stdin:{contents:"export { EditorView } from '@codemirror/view';",resolveDir:process.cwd()},bundle:true,format:'iife',globalName:'Inspector',write:false});
const {EditorView}=w.eval(inspector.outputFiles[0].text+'\nInspector;');
const errors=[];
function mount(source){
 let text=source,revision=0;const listeners=new Set();
 const session={snapshot:()=>({text,editorText:text,revision,lineSeparator:'\n',editingEnabled:true}),subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},assertCanApply(){},requestAutomaticSave:async()=> 'disabled',apply(changes){for(const c of [...changes].reverse())text=text.slice(0,c.from)+c.insert+text.slice(c.to);revision++;for(const fn of listeners)fn(session.snapshot());}};
 const binding=core.mount('live',w.document.querySelector('#editor'),session,e=>errors.push(String(e)),()=>{});
 return {binding,session,view:EditorView.findFromDOM(w.document.querySelector('.cm-editor'))};
}

function key(view,key,shiftKey=false,ctrlKey=false){const codes={Enter:13,Tab:9,Backspace:8,Delete:46,Home:36,End:35,ArrowLeft:37,ArrowRight:39,ArrowUp:38,ArrowDown:40};view.contentDOM.dispatchEvent(new w.KeyboardEvent('keydown',{key,code:key,keyCode:codes[key]??0,shiftKey,ctrlKey,bubbles:true,cancelable:true}));}
async function setup(marked){const at=marked.indexOf('|');assert.ok(at>=0);const source=marked.replace('|','');const result=mount(source);await new Promise(r=>setTimeout(r,40));result.view.dispatch({selection:{anchor:at}});result.view.focus();return {...result,source};}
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
