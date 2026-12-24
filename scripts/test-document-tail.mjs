import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { build } from 'esbuild';

// Virtual tail and paragraph breaks (PAR-EOF-01).
// Run the shipped integration: mode reconfiguration, input owners and host rebases.
const w = new Window({url:'https://paraflow.test/',settings:{enableJavaScriptEvaluation:true,disableCSSFileLoading:true}});
w.document.body.innerHTML='<main></main>';
const core=w.eval(await fs.readFile('dist/editor-core.js','utf8')+'\nParaFlowEditor;');
const out=await build({stdin:{contents:"export {EditorView} from '@codemirror/view'",resolveDir:process.cwd()},bundle:true,format:'iife',globalName:'Inspector',write:false});
const {EditorView}=w.eval(out.outputFiles[0].text+'\nInspector;');
const errors=[];
const watchdog=setTimeout(()=>{console.error('EOF test timed out');process.exit(1)},15000);
async function mount(source) {
 let text=source,revision=0;const listeners=new Set(),commands=[];
 const session={snapshot:()=>({text,editorText:text,revision,lineSeparator:'\n',editingEnabled:true}),subscribe:f=>{listeners.add(f);return()=>listeners.delete(f)},assertCanApply(){},requestAutomaticSave:async()=> 'disabled',apply(changes){for(const c of [...changes].reverse())text=text.slice(0,c.from)+c.insert+text.slice(c.to);revision++;for(const f of listeners)f(session.snapshot())}};
 const binding=core.mount('live',w.document.querySelector('main'),session,e=>errors.push(String(e)),c=>commands.push(c));
 await new Promise(r=>setTimeout(r,20));
 const view=EditorView.findFromDOM(w.document.querySelector('.cm-editor'));
 return {binding,view,commands,text:()=>text,remote(value){text=value;revision++;for(const f of listeners)f(session.snapshot())},
  select(at){view.dispatch({selection:{anchor:at}});view.focus()},
  type(value){const at=view.state.selection.main.head;view.dispatch({changes:{from:at,insert:value},selection:{anchor:at+value.length},userEvent:'input.type'})}};
}
function key(target,key,options={}) {target.dispatchEvent(new w.KeyboardEvent('keydown',{key,keyCode:({Enter:13,Backspace:8,ArrowRight:39,ArrowLeft:37,ArrowDown:40,ArrowUp:38,PageUp:33,Home:36,End:35,a:65})[key]??0,bubbles:true,cancelable:true,...options}));}
function composition(target,phase,data='') {const event=new w.Event(phase,{bubbles:true});Object.defineProperty(event,'data',{value:data});target.dispatchEvent(event);}
const tail=()=>w.document.querySelector('.paraflow-document-tail-input');
const input=(target,text)=>target.dispatchEvent(new w.InputEvent('beforeinput',{inputType:'insertText',data:text,bubbles:true,cancelable:true}));
for (const body of ['EndNeedle','# Heading','- last','> Quote','[本地链接测试](../showcase/overview.md)']) {
 for (const count of [0,1]) {
  console.log('EOF case',JSON.stringify(body),count);
  const original=body+'\n'.repeat(count), t=await mount(original);
  assert.ok(tail(),`${body}: virtual destination`);
  if (!count && body === 'EndNeedle') {
    t.view.dispatch({selection:{anchor:body.length,head:1}});
    t.view.focus();key(t.view.contentDOM,'ArrowRight');
    assert.ok(w.document.activeElement === t.view.contentDOM,'a normal reverse selection ends in the paragraph');
    assert.equal(t.view.state.selection.main.head,body.length);
  }
  // A direct Down starts on the last body row, before the tail owns focus.
  for (const at of [0, Math.floor(body.length / 2), body.length]) {
    t.select(at);key(t.view.contentDOM,'ArrowDown');
    assert.equal(t.text(),original,'Down in the final body row must never append a newline');
    assert.ok(w.document.activeElement === tail(),`${body} at ${at} enters the virtual row`);
    key(tail(),'ArrowLeft');
  }
  t.select(original.length);key(t.view.contentDOM,'ArrowRight');
  assert.ok(w.document.activeElement === tail(),'navigation focuses tail owner');
  if (body === 'EndNeedle') {
    for (const [name, shiftKey, anchor, head] of [
      ['Home', false, 0, 0], ['Home', true, original.length, 0],
      ['a', false, 0, original.length], ['ArrowLeft', true, original.length, 0],
      ['ArrowUp', false, 0, 0], ['PageUp', false, 0, 0],
    ]) {
      key(tail(), name, { ctrlKey: name !== 'PageUp', shiftKey });
      const range=t.view.state.selection.main;
      assert.deepEqual([range.anchor,range.head],[anchor,head], name+' navigates the document');
      assert.ok(w.document.activeElement===t.view.contentDOM);
      if(shiftKey) key(t.view.contentDOM,'ArrowRight');
      else key(t.view.contentDOM,'End',{ctrlKey:true});
      assert.ok(w.document.activeElement===tail(),'return to the virtual endpoint');
    }
  }
  for(let i=0;i<3;i++) key(tail(),'ArrowDown');
  assert.equal(t.text(),original,'navigation does not create source lines');
  if (body.startsWith('[')) {
    key(tail(),'ArrowLeft',{shiftKey:true});
    for (let i=2;i<=3;i++) {
      key(t.view.contentDOM,'ArrowLeft',{shiftKey:true});
      assert.equal(t.view.state.selection.main.anchor,original.length);
      assert.equal(t.view.state.selection.main.head,original.length-i);
      assert.ok(t.view.contentDOM.textContent.includes('overview.md'), 'the extended endpoint is visible');
    }
    key(t.view.contentDOM,'ArrowRight');
    assert.ok(w.document.activeElement === tail(),'collapse to original virtual endpoint');
  }
  key(tail(),'Backspace');assert.equal(t.text(),original,'empty Backspace does not delete source');
  t.select(original.length);key(t.view.contentDOM,'ArrowRight');input(tail(),'new');
  assert.equal(t.text(),body+'\n\nnew\n\n','first input materializes one paragraph');
  // Native undo/redo is a host snapshot, not the otherwise unused CM local undo.
  key(t.view.contentDOM,'z',{ctrlKey:true});assert.deepEqual(t.commands,['undo']);
  const changed=t.text();t.remote(original);assert.equal(t.text(),original);
  t.remote(changed);assert.equal(t.text(),changed);
  await t.binding.prepareToLeave();t.binding.setMode('source');assert.ok(tail() === null,'source has no virtual owner');
  t.binding.setMode('live');assert.equal(t.text(),changed);t.binding.destroy();
 }
}
// Native composition cancellation must leave every original LF intact.
for (const count of [0,1]) {
 console.log('EOF composition',count);
 const original='末尾'+'\n'.repeat(count),t=await mount(original);
 t.select(original.length);key(t.view.contentDOM,'ArrowRight');
 const owner=tail();composition(owner,'compositionstart');
 owner.textContent='ni';composition(owner,'compositionend','');
 assert.equal(t.text(),original);
 
 composition(owner,'compositionstart');owner.textContent='你好';
 composition(owner,'compositionend','你好');
 assert.equal(t.text(),'末尾\n\n你好\n\n');await t.binding.prepareToLeave();t.binding.destroy();
}
for (const source of ['', '\n', '\n\n', '```js\ncode\n\n']) {
 const t=await mount(source);assert.ok(tail() === null,'blank documents and unfinished fences remain literal');t.binding.destroy();
}
for (const count of [2,3,4,5]) {
 const original='EndNeedle'+'\n'.repeat(count),t=await mount(original);
 assert.ok(tail() === null,'reuse existing editable paragraphs');
 t.select(original.length);t.type('real');
 assert.equal(t.text(),original+'real','existing source paragraph is preserved');t.binding.destroy();
}
for (const count of [0,1]) {
 const original='EndNeedle'+'\n'.repeat(count),t=await mount(original);
 t.select(original.length);key(t.view.contentDOM,'ArrowRight');key(tail(),'Enter');
 assert.equal(t.text(),'EndNeedle\n\n\n\n','Enter materializes one empty paragraph with two boundaries');
 assert.equal(t.view.state.selection.main.head,11,'Enter stays in the new empty paragraph');
 t.remote(original);t.binding.destroy();
}
// Actual user failure: empty-body inverse history survives a shorter Source edit,
// then the native host rebases it. Before the fix mapPos used length+1 and threw.
for (const count of [0,1,2,3,4]) {
 const t=await mount('EndNeedle'+'\n'.repeat(count));
 t.select(t.text().length);t.type('1');key(t.view.contentDOM,'Enter');
 await t.binding.prepareToLeave();t.binding.setMode('source');
 t.select(t.text().length);key(t.view.contentDOM,'Backspace');
 const shorter=t.text();t.remote(shorter+'\n');
 t.binding.setMode('live');key(t.view.contentDOM,'Enter');t.type('test');key(t.view.contentDOM,'Enter');
 const expected=t.text();await t.binding.prepareToLeave();t.binding.setMode('source');
 assert.equal(t.text(),expected,'roundtrip preserves source');
 t.remote(shorter);t.remote(expected);t.binding.setMode('live');t.binding.setMode('source');
 assert.equal(t.text(),expected,'repeated history rebases preserve source');t.binding.destroy();
}
clearTimeout(watchdog);assert.deepEqual(errors,[]);await w.happyDOM.close();
console.log('EOF passed: 0/1/2/3/4/5 LF, block endings, no-write navigation, input, composition commit/cancel, Source deletion and host-history rebases.');
