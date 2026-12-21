import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { build } from 'esbuild';
const w = new Window({ settings: { enableJavaScriptEvaluation: true } });
const bundle = await build({ entryPoints: ['src/webview/status-menu.ts'], bundle: true, format: 'iife', globalName: 'StatusPopup', write: false });
const {statusMenu} = w.eval(bundle.outputFiles[0].text+'\nStatusPopup;');
w.document.body.innerHTML='<div id="editor"><div contenteditable="true" id="content">Untouched</div></div><button id="outside">Outside</button>';
const sent=[]; let restored=0;
const popup=statusMenu(w.document.querySelector('#editor'),m=>sent.push(m),()=>restored++);
const menu=id=>({type:'statusMenu',kind:'statistics',id,title:'Word Count',items:[{id:'words',label:'Words',detail:'31',checked:true},{id:'characters',label:'Characters',detail:'169',checked:false}]});
popup.show(menu('1'));
assert.equal(w.document.activeElement.dataset.item,'words');
function press(key, options = {}, handled = false) {
  const event = new w.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options });
  if (handled) event.preventDefault();
  w.document.activeElement.dispatchEvent(event);
  return event.defaultPrevented;
}
for (const modifier of ['ctrlKey', 'altKey', 'metaKey', 'shiftKey', 'isComposing']) {
  assert.equal(press('ArrowDown', { [modifier]: true }), false, modifier);
  assert.equal(w.document.activeElement.dataset.item, 'words');
}
press('ArrowDown', {}, true);
assert.equal(press('Escape', { isComposing: true }), false);
assert.equal(w.document.activeElement.dataset.item, 'words');
for (const [key, item] of [['ArrowUp', 'characters'], ['Home', 'words'], ['End', 'characters'], ['ArrowDown', 'words'], ['ArrowDown', 'characters']]) {
  assert.equal(press(key), true, key);
  assert.equal(w.document.activeElement.dataset.item, item, key);
}
w.document.activeElement.click();assert.equal(sent.at(-1).item,'characters');assert.equal(restored,1);
assert.equal(w.document.querySelector('[role=menu]'),null);
popup.show(menu('2'));w.document.activeElement.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
assert.equal(sent.at(-1).item,undefined);assert.equal(restored,2);
popup.show(menu('3'));w.document.querySelector('#outside').dispatchEvent(new w.PointerEvent('pointerdown',{bubbles:true}));
assert.equal(w.document.querySelector('[role=menu]'),null);assert.equal(restored,2,'outside click keeps its own focus');
popup.show(menu('4'));w.dispatchEvent(new w.Event('blur'));assert.equal(w.document.querySelector('[role=menu]'),null);
popup.show(menu('5'));popup.show(menu('6'));assert.equal(w.document.querySelectorAll('[role=menu]').length,1);assert.equal(sent.at(-1).id,'5');
assert.equal(press('Tab', { shiftKey: true }), true);
assert.equal(restored, 3);
assert.equal(w.document.querySelector('[role=menu]'), null);
popup.show(menu('7'));
popup.destroy();assert.equal(sent.at(-1).id,'7');assert.equal(w.document.querySelector('#content').textContent,'Untouched');
await w.happyDOM.close();console.log('Status popup passed: focus, keyboard, choice, dismissal, replacement and document preservation.');
