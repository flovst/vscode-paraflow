import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
const window = new Window({ url: 'https://paraflow.test/', width: 1200, height: 900, settings: { enableJavaScriptEvaluation: true, disableCSSFileLoading: true } });
const document = window.document;
// Browsers deliver selectionchange after the current task. Happy DOM emits it
// synchronously during Selection.collapse, which re-enters CM's own DOM update.
let selectionQueued = false;
const deferredSelectionEvents = new WeakSet();
document.addEventListener('selectionchange', event => {
  if (deferredSelectionEvents.has(event)) return;
  event.stopImmediatePropagation();
  if (selectionQueued) return;
  selectionQueued = true;
  queueMicrotask(() => {
    selectionQueued = false;
    const next = new window.Event('selectionchange');
    deferredSelectionEvents.add(next);
    document.dispatchEvent(next);
  });
}, true);
document.body.innerHTML = '<main id="editor"></main>';
document.body.dataset.resourceBase = 'https://paraflow.test/';
document.body.dataset.katexCss = 'data:text/css,';
const core = window.eval(await fs.readFile('dist/editor-core.js', 'utf8') + '\nParaFlowEditor;');
let text = '# Search\n\nOrdinaryNeedle\n\n中文💡 [Repeat](path/Repeat.md) **Repeat**\n\n$MathNeedle$\n\n- [x] completed\n\n***\n\n| A | B |\n| --- | --- |\n| LeftNeedle | RightNeedle |\n\n<table>\n<tr><td>HtmlNeedle</td><td>中文</td></tr>\n</table>\n\n> [!note]- Folded\n> FoldedNeedle\n\n<!-- HiddenNeedle -->\n\n```js\nconst CodeNeedle = 1;\n```\n\n\n\nEndNeedle\n';
let revision = 0;
const subscribers = new Set(), errors = [];
window.addEventListener('error', event => errors.push(String(event.error?.stack ?? event.message)));
const session = {
  snapshot: () => ({ editorText: text, text, revision, lineSeparator: '\n', editingEnabled: true }),
  subscribe: fn => { subscribers.add(fn); return () => subscribers.delete(fn); },
  assertCanApply() {}, requestAutomaticSave: async () => 'disabled',
  apply(changes) { for (const c of [...changes].reverse()) text = text.slice(0, c.from) + c.insert + text.slice(c.to); revision++; subscribers.forEach(fn => fn(session.snapshot())); },
};
const binding = core.mount('live', document.querySelector('#editor'), session, e => errors.push(String(e)), () => {});
await new Promise(resolve => setTimeout(resolve, 200));
assert.ok(document.querySelector('.paraflow-html-table'), 'plain HTML table is enabled by the host resource context');
assert.equal(document.querySelector('.cm-content').textContent.includes('FoldedNeedle'), false, 'folded content starts hidden');
const findKey = (target, shiftKey) => target.dispatchEvent(new window.KeyboardEvent('keydown', {
  key: 'f', code: 'KeyF', keyCode: 70, ctrlKey: true, shiftKey, bubbles: true, cancelable: true,
}));
const content = document.querySelector('.cm-content');
assert.equal(findKey(content, true), true, 'workspace search stays with VS Code');
assert.equal(document.querySelector('input[name="search"]'), null);
assert.equal(findKey(content, false), false, 'Ctrl+F opens document search');
const search = document.querySelector('input[name="search"]');
function find(value) {
  search.value = value; search.dispatchEvent(new window.Event('input', { bubbles: true }));
  search.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  return binding.viewState().selection;
}
for (const value of ['OrdinaryNeedle', 'HtmlNeedle', 'FoldedNeedle', 'HiddenNeedle', 'CodeNeedle', 'LeftNeedle | RightNeedle']) {
  const selection = find(value);
  assert.equal(text.slice(selection.anchor, selection.head), value, `exact source match: ${value}`);
  if (value === 'HtmlNeedle') assert.equal(document.querySelector('.paraflow-html-table'), null, 'HTML search reveals the matched source');
  if (value === 'FoldedNeedle') assert.ok(document.querySelector('.cm-content').textContent.includes(value), 'search unfolds the hidden callout');
}
document.querySelector('button[name="re"]').click();
const blank = find('^$');
assert.equal(blank.anchor, blank.head, 'empty-line match is a source cursor');
assert.ok(blank.head === 0 || text[blank.head - 1] === '\n');
assert.ok(blank.head === text.length || text[blank.head] === '\n', 'visual spacing is never a match');
binding.toggleFind();
for (const mode of ['live', 'source']) {
  binding.setMode(mode);
  const before = binding.viewState().selection;
  binding.revealSourceRange(text.indexOf('EndNeedle'));
  assert.deepEqual(binding.viewState().selection, before, 'preview keeps the editing selection');
  for (const word of ['# Search', 'Repeat.md', 'Repeat', '**Repeat**', 'MathNeedle', '[x]', '***',
    '> [!note]', 'HtmlNeedle', 'HiddenNeedle', '```js', '```', 'CodeNeedle', 'LeftNeedle | RightNeedle']) {
    const anchor = text.lastIndexOf(word), head = anchor + word.length;
    binding.revealSourceRange({ anchor, head });
    assert.deepEqual({ ...binding.viewState().selection }, { anchor, head });
    if (mode === 'live' && word.startsWith('```')) {
      assert.equal(document.querySelector('.paraflow-code-row'), null);
      assert.ok(document.querySelector('.cm-content').textContent.includes('```jsconst CodeNeedle = 1;```'));
    }
    if (mode === 'live' && word === 'CodeNeedle') assert.ok(document.querySelector('.paraflow-code-row'), 'code preview returns');
    assert.equal([...document.querySelectorAll('.cm-content .paraflow-source-hit')].map(e => e.textContent).join(''), word, mode + ' exact source highlight');
  }
}
assert.equal(revision, 0);
binding.setMode('live');
binding.restoreViewState({ selection: { anchor: 0, head: 0 } });
assert.equal(document.querySelector('.paraflow-source-hit'), null, 'editing clears source highlight');
assert.ok(document.querySelector('.paraflow-html-table'), 'HTML preview returns after leaving a match');
const target = binding.htmlTableTarget(text.indexOf('<table>'));
assert.ok(target);
const inputAt = text.indexOf('中文', text.indexOf('<table>')) + 2;
assert.equal(binding.htmlTableCellInput(target, 0, 1, inputAt, inputAt, '你', 'composition').kind, 'applied');
assert.ok(text.includes('<td>中文你</td>'), 'HTML cell edit commits source without changing tags');
const htmlCell = document.querySelector('.paraflow-html-table tr td:last-child [contenteditable="true"]');
assert.ok(htmlCell);
htmlCell.focus();
// Chromium blurs the old editable cell synchronously when render replaces it.
// Happy DOM omits that event; reproduce the browser lifecycle during removal.
let replacementBlurs = 0;
const removeElement = window.Element.prototype.remove;
window.Element.prototype.remove = function () {
  if (this === htmlCell) {
    replacementBlurs++;
    this.dispatchEvent(new window.FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
  }
  return removeElement.call(this);
};
const range = document.createRange(); range.selectNodeContents(htmlCell); range.collapse(false);
document.getSelection().removeAllRanges(); document.getSelection().addRange(range);
htmlCell.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true }));
htmlCell.dispatchEvent(Object.assign(new window.Event('compositionupdate', { bubbles: true }), { data: 'ni' }));
htmlCell.dispatchEvent(Object.assign(new window.Event('compositionend', { bubbles: true }), { data: '你' }));
await binding.prepareToLeave();
assert.ok(replacementBlurs > 0, 'composition replaces the focused cell inside the editor update');
window.Element.prototype.remove = removeElement;
assert.ok(text.includes('<td>中文你你</td>'), 'HTML DOM composition commits through the same source owner');
const restartedCell = document.querySelector('.paraflow-html-table tr td:last-child [contenteditable="true"]');
restartedCell.focus();
const restartRange = document.createRange(); restartRange.selectNodeContents(restartedCell); restartRange.collapse(false);
document.getSelection().removeAllRanges(); document.getSelection().addRange(restartRange);
restartedCell.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true }));
restartedCell.dispatchEvent(Object.assign(new window.Event('compositionupdate', { bubbles: true }), { data: 'n' }));
document.hasFocus = () => false;
let left = false;
const leave = Promise.resolve(binding.prepareToLeave()).then(() => { left = true; });
document.hasFocus = () => true;
restartedCell.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true }));
await Promise.resolve();
assert.equal(left, false, 'save waiter remains pending across a restarted HTML composition');
assert.ok(restartedCell.isConnected, 'new native composition retains its original DOM target');
restartedCell.dispatchEvent(Object.assign(new window.Event('compositionupdate', { bubbles: true }), { data: 'ni' }));
restartedCell.dispatchEvent(Object.assign(new window.Event('compositionend', { bubbles: true }), { data: '你' }));
await leave;
assert.ok(text.includes('<td>中文你你n你</td>'), 'interrupted HTML preedit and next native commit both survive');
assert.deepEqual(errors, []);
binding.destroy(); await window.happyDOM.close();
console.log('Search matrix: source ranges, hidden markers, math, HTML editing, folded/cross-cell matches and empty lines passed.');
