import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { build } from 'esbuild';
const window = new Window({ url: 'https://paraflow.test/', width: 1200, height: 900, settings: { enableJavaScriptEvaluation: true, disableCSSFileLoading: true } });
window.document.body.innerHTML = '<div id="editor"></div>';
window.document.body.dataset.katexCss = 'data:text/css,';
window.document.body.dataset.resourceBase = 'https://paraflow.test/';
const core = window.eval((await fs.readFile('dist/editor-core.js', 'utf8')) + '\nParaFlowEditor;');
const inspector = await build({ stdin: { contents: "export { EditorView } from '@codemirror/view';", resolveDir: process.cwd() }, bundle: true, format: 'iife', globalName: 'CMInspector', write: false });
const { EditorView } = window.eval(inspector.outputFiles[0].text + '\nCMInspector;');
const errors = [], subscribers = new Set();
let text = '# 标题\n\n正文 **加粗** 和 $E=mc^2$。\n\n- 第一项\n- [ ] 任务\n\n> 引用\n\n| A | B |\n| - | - |\n| 一 | 二 |\n', revision = 0;
const session = {
  snapshot: () => ({ editorText: text, text, revision, lineSeparator: '\n', editingEnabled: true }),
  subscribe: listener => { subscribers.add(listener); return () => subscribers.delete(listener); },
  assertCanApply() {}, requestAutomaticSave: async () => 'disabled',
  apply(changes) { for (const c of [...changes].reverse()) text = text.slice(0, c.from) + c.insert + text.slice(c.to); revision++; subscribers.forEach(fn => fn(session.snapshot())); },
};
const selections = [];
const binding = core.mount('live', window.document.querySelector('#editor'), session, error => errors.push(String(error)), () => {}, selection => selections.push({ anchor: selection.anchor, head: selection.head }));
await new Promise(resolve => setTimeout(resolve, 200));
assert.ok(window.document.querySelector('.cm-editor'));
assert.ok(window.document.querySelector('.cm-content').textContent.includes('正文'));
const rootView = EditorView.findFromDOM(window.document.querySelector('.cm-editor'));
// Happy DOM has no viewport layout. Feed the mounted inline plugin the same
// overlapping, split and returning visible ranges that occur on scroll.
const inline = rootView.plugins.map(p => p.value).find(p => p?.activeInlineRanges);
const top = {from: 0, to: text.indexOf('- 第一')}, end = {from: top.to, to: text.length};
const scroll = (...visibleRanges) => {
  const {state} = rootView;
  inline.update({state, startState:state, view:{state, visibleRanges}, viewportChanged:true});
  return [inline.decorations.size, inline.activeInlineRanges.length];
};
const visible = scroll(top);
assert.ok(visible[0] > 0);
assert.deepEqual(scroll(top), visible, 'overlapping viewports do not duplicate decorations');
scroll(top,end); scroll(end);
assert.deepEqual(scroll(top), visible, 'returning preserves the inline projection');
const originalPosAtCoords = rootView.posAtCoords;
const sourceSelection = { anchor: text.indexOf('正文'), head: text.indexOf('正文') + 2 };
binding.restoreViewState({ selection: sourceSelection });
rootView.posAtCoords = () => sourceSelection.anchor + 1; // happy-dom has no text layout.
const sourceContent = rootView.contentDOM;
sourceContent.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, button: 0 }));
const sourceDrag = new window.Event('dragstart', { bubbles: true, cancelable: true });
const textNode = window.document.createTreeWalker(sourceContent, window.NodeFilter.SHOW_TEXT).nextNode();
assert.ok(textNode);
const onDragError = event => errors.push(event.message);
window.addEventListener('error', onDragError);
textNode.dispatchEvent(sourceDrag); // Chromium targets the text node, not the editor element.
window.removeEventListener('error', onDragError);
assert.equal(sourceDrag.defaultPrevented, true, 'host enables ParaFlow selected-text drag prevention in the actual mounted core');
window.document.dispatchEvent(new window.Event('pointerup', { bubbles: true }));
const resetDrag = new window.Event('dragstart', { bubbles: true, cancelable: true });
sourceContent.dispatchEvent(resetDrag);
assert.equal(resetDrag.defaultPrevented, false, 'pointer release clears the armed text selection drag');
rootView.posAtCoords = originalPosAtCoords;
binding.setMode('source'); binding.setMode('live');
text += '\n外部同步正文'; revision++; subscribers.forEach(fn => fn(session.snapshot()));
assert.ok(window.document.querySelector('.cm-content').textContent.includes('外部同步正文'));
assert.deepEqual(errors, []);
assert.equal(binding.applyEdit({ from: text.length, to: text.length, insert: '\nLP事务' }, binding.revision()), true);
await Promise.resolve();
assert.ok(text.endsWith('LP事务'));
assert.ok(selections.some(selection => selection.head === text.length));
await binding.prepareToLeave();
await binding.focus();
const find = new window.KeyboardEvent('keydown', { key: 'f', code: 'KeyF', ctrlKey: true, bubbles: true, cancelable: true });
window.document.querySelector('.cm-content').dispatchEvent(find);
assert.equal(find.defaultPrevented, true, 'baseline CM search consumes Ctrl+F');
binding.toggleFind();
// Exercise nested-control event routing without claiming simulated DOM has
// the real table layout (covered by the isolated VS Code keyboard check).
const table = window.document.querySelector('.paraflow-table-block');
assert.ok(table);
const cellInput = window.document.createElement('input');
table.append(cellInput); cellInput.focus();
const cellFind = new window.KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true });
cellInput.dispatchEvent(cellFind);
assert.equal(cellFind.defaultPrevented, true, 'table control opens document find');
assert.ok(window.document.querySelector('.paraflow-document-search'));
await Promise.resolve();
assert.equal(window.document.activeElement?.getAttribute('name'), 'search', 'find retains input focus after nested-control handoff');
cellInput.remove();
const searchInput = window.document.querySelector('input[name="search"]');
searchInput.value = '一';
searchInput.dispatchEvent(new window.Event('input', { bubbles: true }));
searchInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
// Skip the list's first occurrence and select the table occurrence.
if (binding.viewState().selection.head < text.indexOf('| 一')) {
  searchInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
}
assert.equal(window.document.querySelector('.paraflow-table-block'), null, 'selected table search match reveals its source');
assert.equal(text.slice(binding.viewState().selection.anchor, binding.viewState().selection.head), '一');
binding.restoreViewState({ selection: { anchor: 0, head: 0 } });
assert.ok(window.document.querySelector('.paraflow-table-block'), 'table preview returns after leaving the search match');
// Suspended native IME must retain its DOM owner until its real end event.
// This checks the handoff contract; OS candidate behavior is tested in VS Code.
const imeOwner = window.document.createElement('input');
window.document.querySelector('.cm-editor').append(imeOwner);
imeOwner.focus();
imeOwner.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true }));
let passiveSettled = false;
const passive = Promise.resolve(binding.whenInputSettled()).then(() => { passiveSettled = true; });
await Promise.resolve();
assert.equal(passiveSettled, false, 'passive observer waits for native completion');
assert.ok(window.document.activeElement === imeOwner, 'observing completion never blurs the input owner');
const originalHasFocus = window.document.hasFocus;
window.document.hasFocus = () => false;
let inputSettled = false;
const handoff = Promise.resolve(binding.prepareToLeave()).then(() => { inputSettled = true; });
await Promise.resolve();
assert.equal(inputSettled, false, 'handoff waits for suspended IME');
assert.ok(window.document.activeElement === imeOwner, 'inactive window retains composition owner');
imeOwner.dispatchEvent(new window.CompositionEvent('compositionend', { bubbles: true, data: '你' }));
await handoff;
await passive;
assert.equal(passiveSettled, true);
window.document.hasFocus = originalHasFocus;
imeOwner.remove();
// A new real composition after an interrupted handoff must preserve the old
// table preedit and permit the next committed word, without an overlap error.
binding.toggleFind();
await new Promise(resolve => setTimeout(resolve, 100));
const imeCell = window.document.querySelector('tbody .paraflow-table-cell-input');
assert.ok(imeCell);
// Cell text uses its own DOM selection, outside CM's selected-text drag policy.
const selectedCellRange = window.document.createRange();
selectedCellRange.selectNodeContents(imeCell);
window.document.getSelection().removeAllRanges();
window.document.getSelection().addRange(selectedCellRange);
const beforeDrag = text;
const dragText = new window.Event('dragstart', { bubbles: true, cancelable: true });
imeCell.dispatchEvent(dragText);
assert.equal(dragText.defaultPrevented, true, 'selected table text cannot be dragged to move it');
assert.equal(text, beforeDrag);
window.document.getSelection().collapse(imeCell, 0);
const unselectedDrag = new window.Event('dragstart', { bubbles: true, cancelable: true });
imeCell.dispatchEvent(unselectedDrag);
assert.equal(unselectedDrag.defaultPrevented, false, 'policy leaves non-text-selection drag gestures alone');
imeCell.focus();
const cellRange = window.document.createRange();
cellRange.selectNodeContents(imeCell); cellRange.collapse(false);
window.document.getSelection().removeAllRanges();
window.document.getSelection().addRange(cellRange);
imeCell.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true }));
imeCell.dispatchEvent(Object.assign(new window.Event('compositionupdate', { bubbles: true }), { data: 'n' }));
window.document.hasFocus = () => false;
const interrupted = Promise.resolve(binding.prepareToLeave());
window.document.hasFocus = () => true;
imeCell.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true }));
imeCell.dispatchEvent(Object.assign(new window.Event('compositionupdate', { bubbles: true }), { data: 'ni' }));
imeCell.dispatchEvent(Object.assign(new window.Event('compositionend', { bubbles: true }), { data: '你' }));
await interrupted;
await binding.prepareToLeave();
assert.ok(text.includes('一n你'), JSON.stringify({ text, errors }));
assert.deepEqual(errors, []);
window.document.hasFocus = originalHasFocus;
binding.destroy();
// Short ASCII frontmatter and indented list separators have different heights.
// CodeMirror samples bare text as its default line height on a viewport change.
text = '---\naliases:\n  - note\n---\n\n- one\n  \n- two\n\n正文';
window.document.body.dataset.nativeFind = 'true';
const native = core.mount('live', window.document.querySelector('#editor'), session, error => errors.push(String(error)), () => {});
await native.focus();
for (const selector of ['.paraflow-metadata-line', '.paraflow-list-blank-gap-head']) {
  const row = window.document.querySelector(selector);
  assert.ok(row?.textContent.length && row.firstElementChild?.textContent === row.textContent, selector);
}
const nativeFind = new window.KeyboardEvent('keydown', { key: 'f', code: 'KeyF', ctrlKey: true, bubbles: true, cancelable: true });
window.document.querySelector('.cm-content').dispatchEvent(nativeFind);
assert.equal(nativeFind.defaultPrevented, false, 'native experiment leaves Ctrl+F unconsumed by CM');
assert.equal(window.document.querySelector('.paraflow-document-search'), null, 'native experiment must not open the old CM panel');
native.destroy(); await window.happyDOM.close();
console.log('Editor DOM smoke: mount, math, lists, tables, mode switching and remote update passed.');
console.log('Editor behavior: LP edit/selection callback and native-find shortcut release passed (not a native search semantic test).');





