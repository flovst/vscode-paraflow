import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';

const window = new Window({ url: 'https://paraflow.test/', settings: { enableJavaScriptEvaluation: true, disableCSSFileLoading: true } });
window.document.body.innerHTML = '<main id="editor"></main>';
window.document.body.dataset.katexCss = 'data:text/css,';
window.document.body.dataset.resourceBase = 'https://paraflow.test/';
const core = window.eval(await fs.readFile('dist/editor-core.js', 'utf8') + '\nParaFlowEditor;');
let text = '# History\n\nBody\n\n| Left | Right |\n| --- | --- |\n| Cell | Value |\n\n<table><tr><td>HTML cell</td></tr></table>\n', revision = 0;
const listeners = new Set(), commands = [], errors = [];
const session = {
  snapshot: () => ({ editorText: text, text, revision, lineSeparator: '\n', editingEnabled: true }),
  subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  assertCanApply() {}, requestAutomaticSave: async () => 'disabled',
  apply(changes) {
    for (const c of [...changes].reverse()) text = text.slice(0, c.from) + c.insert + text.slice(c.to);
    revision++; listeners.forEach(listener => listener(session.snapshot()));
  },
};
let binding = core.mount('live', window.document.querySelector('main'), session, error => errors.push(String(error)), command => commands.push(command));
await new Promise(resolve => setTimeout(resolve, 100));
binding.applyEdit({ from: 9, to: 9, insert: ' edited' }, binding.revision());
const expected = text;
for (const selector of ['.cm-content', '.paraflow-table-cell-input', '.paraflow-html-table [contenteditable="true"]']) {
  const surface = window.document.querySelector(selector);
  assert.ok(surface, selector);
  surface.focus();
  for (const [key, shiftKey, command] of [['z', false, 'undo'], ['z', true, 'redo'], ['y', false, 'redo'], ['s', false, 'save']]) {
    commands.length = 0;
    const event = new window.KeyboardEvent('keydown', { key, code: 'Key' + key.toUpperCase(), ctrlKey: true, shiftKey, bubbles: true, cancelable: true });
    surface.dispatchEvent(event);
    assert.deepEqual(commands, [command], `${selector}: keyboard ${command} reaches the VS Code bridge exactly once`);
    assert.equal(event.defaultPrevented, true);
    assert.equal(text, expected, 'local CM history must not also mutate source');
  }
  for (const command of ['undo', 'redo']) {
    commands.length = 0;
    const event = new window.InputEvent('beforeinput', { inputType: command === 'undo' ? 'historyUndo' : 'historyRedo', bubbles: true, cancelable: true });
    surface.dispatchEvent(event);
    assert.deepEqual(commands, [command], `${selector}: native input history routes to VS Code`);
    assert.equal(event.defaultPrevented, true);
    assert.equal(text, expected);
  }
}
assert.deepEqual(errors, []);
// A native history snapshot recreates projection DOM. Restore its source caret
// through the core cell APIs before focusing, or typing lands after the table.
for (const [needle, selector] of [['Cell', '.paraflow-table-cell-input'], ['HTML cell', '.paraflow-html-table [contenteditable="true"]']]) {
  text = text.replace(needle, needle + '你'); revision++;
  listeners.forEach(listener => listener(session.snapshot()));
  const head = text.indexOf(needle) + needle.length + 1;
  binding.restoreEditingSelection({ anchor: head, head });
  await binding.focus();
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(window.document.activeElement.matches(selector), true, `${needle}: native history restores the cell DOM input`);
  assert.equal(binding.viewState().selection.head, head);
}
// A mode switch destroys the view. Restoring source offsets must restore the
// nested editing owner as well, before accepting the next physical key.
for (const [needle, selector] of [['Cell', '.paraflow-table-cell-input'], ['HTML cell', '.paraflow-html-table [contenteditable="true"]']]) {
  const head = text.indexOf(needle) + needle.length;
  binding.restoreEditingSelection({anchor:head,head});await binding.focus();
  const state=binding.viewState();binding.destroy();
  binding=core.mount('live',window.document.querySelector('main'),session,e=>errors.push(String(e)),()=>{});
  binding.restoreViewState(state);await binding.focus();
  await new Promise(resolve=>setTimeout(resolve,50));
  assert.equal(window.document.activeElement.matches(selector),true,`${needle}: mode remount restores nested input owner`);
  assert.equal(binding.viewState().selection.head,head);
}
binding.destroy(); await window.happyDOM.close();
console.log('Host history: root and both table surfaces route keyboard and native history to VS Code, without local edits.');
