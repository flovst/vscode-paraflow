import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { Window } from 'happy-dom';
import { build } from 'esbuild';

const w = new Window({ url: 'https://paraflow.test/', settings: {
  enableJavaScriptEvaluation: true, disableCSSFileLoading: true, enableImageFileLoading: false,
  suppressInsecureJavaScriptEnvironmentWarning: true,
} });
const bundle = await fs.readFile('dist/editor-core.js', 'utf8');
const core = w.eval(bundle + '\nParaFlowEditor;');
const inspect = await build({
  stdin: {contents: "export { EditorView } from '@codemirror/view';", resolveDir: process.cwd()},
  bundle: true, format: 'iife', globalName: 'Inspector', write: false,
});
const { EditorView } = w.eval(inspect.outputFiles[0].text + '\nInspector;');
const document = w.document;
document.body.dataset.resourceBase = 'https://paraflow.test/';
const editor = document.createElement('div');
document.body.append(editor);

const source = [
  'Before',
  '| ![icon](image.png) | B | C | D | E | F | G |\n| --- | --- | --- | --- | --- | --- | --- |\n| Left | $x+1$ | $a^2$ | [[folder/Page\\|Wiki]] | [go][ref] | <u>$x$</u><br>End | Right |',
  'After',
  '[ref]: note.md',
  '<table><tr><td>HTML</td><td>Cell</td></tr></table>'
].join('\n\n');
let text = source, revision = 0, editingEnabled = true;
const errors = [], listeners = new Set();
function publish() {
  revision++;
  for (const listener of listeners) listener(session.snapshot());
}
const session = {
  snapshot: () => ({ text, editorText: text, revision, lineSeparator: '\n', editingEnabled }),
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  assertCanApply() {},
  requestAutomaticSave: async () => 'disabled',
  apply(changes) {
    for (const c of [...changes].reverse()) text = text.slice(0, c.from) + c.insert + text.slice(c.to);
    publish();
  },
};
const binding = core.mount('live', editor, session, error => errors.push(String(error)), () => {});
const view = EditorView.findFromDOM(editor.querySelector('.cm-editor'));
const cells = () => [...editor.querySelectorAll('.paraflow-markdown-table tbody .paraflow-table-cell-input')];
const projections = () => cells().map(cell => cell.firstElementChild);
function checkRetained(before, except = []) {
  assert.equal(cells().length, before.length);
  for (const [i, node] of projections().entries())
    if (!except.includes(i)) assert.ok(node === before[i], 'unrelated cell ' + i + ' was repainted');
}
function replace(needle, insert) {
  const from = text.indexOf(needle);
  assert.ok(from >= 0, needle);
  view.dispatch({changes: {from, to: from + needle.length, insert}, selection: {anchor: 1}});
  assert.equal(view.state.doc.toString(), text);
}
function type(cell, node, offset, char) {
  cell.focus();
  document.getSelection().setBaseAndExtent(node, offset, node, offset);
  const event = new w.InputEvent('beforeinput', {inputType: 'insertText', data: char, bubbles: true, cancelable: true});
  cell.dispatchEvent(Object.assign(event, {getTargetRanges: () => []}));
  assert.deepEqual(errors, []);
  assert.equal(view.state.doc.toString(), text);
  assert.ok(document.activeElement === cell);
  assert.equal(binding.viewState().selection.head, text.indexOf(char) + char.length);
}

try {
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(cells().length, 7);
  assert.equal(editor.querySelectorAll('.paraflow-html-table').length, 1);
  const first = projections();
  const icon = editor.querySelector('thead img');
  assert.equal(icon.src, 'https://paraflow.test/image.png');
  const formula = first[1].querySelector('.katex');
  assert.ok(formula);
  assert.equal(first[5].querySelector('.katex'), null, 'math inside inline HTML stays literal');
  assert.equal(first[5].textContent, '<u>$x$</u>\nEnd');
  replace('Before', 'Preface\n\nBefore');
  replace('After', 'A\tfter');
  replace('face', 'amble');
  replace('amble', 'fix');
  checkRetained(first);
  assert.ok(icon === editor.querySelector('thead img'));

  // Use the retained DOM selection after several offset changes. No helper
  // re-focuses the cell by a freshly computed source coordinate.
  type(cells()[0], first[0].firstChild, 2, '甲');
  assert.ok(text.includes('Le甲ft'));
  checkRetained(first, [0]);
  type(cells()[3], first[3].querySelector('.paraflow-live-wiki').firstChild, 2, '乙');
  assert.ok(text.includes('Wi乙ki'));
  checkRetained(first, [0, 3]);
  type(cells()[5], first[5].lastChild, 1, '丙');
  assert.ok(text.includes('<br>E丙nd'));
  assert.ok(formula === cells()[1].querySelector('.katex'));

  cells()[6].dispatchEvent(new w.PointerEvent('pointerdown', {
    button: 0, isPrimary: true, shiftKey: true, bubbles: true, cancelable: true,
  }));
  assert.equal(editor.querySelectorAll('[data-grid-selected]').length, 2);
  document.body.dataset.resourceBase = 'https://paraflow.test/other/';
  replace('[ref]: note.md', 'removed');
  assert.equal(editor.querySelector('thead img').src, 'https://paraflow.test/other/image.png');
  assert.equal(editor.querySelectorAll('[data-grid-selected]').length, 0);
  assert.equal(cells()[4].textContent, '[go][ref]');
  replace('removed', '[ref]: new.md');
  assert.equal(cells()[4].textContent, 'go');
  assert.ok(formula === cells()[1].querySelector('.katex'));

  // Revealing a formula must not replace its neighbor. A real formula edit
  // must replace the affected output even after the table has moved.
  const other = cells()[2].querySelector('.katex');
  assert.ok(other);
  const anchor = text.indexOf('$x+1$') + 1;
  binding.restoreEditingSelection({anchor, head: anchor});
  await binding.focus();
  assert.equal(cells()[1].textContent, '$x+1$');
  assert.ok(cells()[2].querySelector('.katex') === other);
  replace('$x+1$', '$y+1$');
  assert.ok(cells()[1].querySelector('.katex').textContent.includes('y'));
  assert.ok(cells()[2].querySelector('.katex') === other);

  replace('| --- |', '| ---: |');
  assert.equal(cells()[0].parentElement.style.textAlign, 'right');
  replace('Right |', 'Right |\n| 1 | 2 | 3 | 4 | 5 | 6 | 7 |');
  assert.equal(cells().length, 14);
  assert.equal(cells()[13].textContent, '7');
  editingEnabled = false;
  publish();
  assert.equal(cells()[0].getAttribute('contenteditable'), 'false');
  editingEnabled = true;
  publish();
  assert.equal(cells()[0].getAttribute('contenteditable'), 'true');

  // The HTML source menu must preserve the original until the user accepts
  // the listed losses. Each merged anchor contributes exactly one cell.
  const merged = '<table><tr><td rowspan="2" colspan="2" style="vertical-align:middle"><strong>two</strong></td>' +
    '<td>Q</td></tr><tr><td><p><u>R</u></p>S</td></tr></table>';
  const convert = async (value) => {
    text = value;
    publish();
    const pos = text.indexOf('two');
    binding.restoreEditingSelection({anchor:pos+2, head:pos+1});
    await binding.focus();
    const button = editor.querySelector('[data-table-panel=source] > button');
    if (!button.closest('details').open) editor.querySelector('.paraflow-table-toolbar-source').click();
    button.click();
    await Promise.resolve();
    return editor.querySelector('.paraflow-table-conversion-review');
  };
  let review = await convert(merged);
  assert.match(review.textContent, /Row 1 Column 1 Keep merged.*2 × 2/);
  assert.match(review.textContent, /vertical-align=middle/);
  assert.match(review.textContent, /Row 2 Column 3 Remove inline formatting u/);
  assert.equal(text, merged);
  review.querySelector('button').click();
  assert.equal(text, merged);
  const stale = (await convert(merged)).lastElementChild;
  text = merged.replace('Q','fresh');
  publish();
  stale.click();
  assert.equal(text, merged.replace('Q','fresh'));
  review = await convert(merged);
  review.lastElementChild.click();
  await Promise.resolve();
  assert.equal(text, '|  |  |  |\n| --- | --- | --- |\n| **two** |  | Q |\n|  |  | R<br>S |');
  const selected = () => {
    const pos = text.indexOf('two');
    assert.deepEqual({...binding.viewState().selection},{anchor:pos+2,head:pos+1});
    assert.ok(document.activeElement.closest('.paraflow-table-cell-input,.paraflow-table-cell-content'));
  };
  selected();
  await convert('| A | B |\n| --- | --- |\n| one | **two** |');
  assert.match(text, /<strong>two<\/strong>/);
  selected();
  await convert(text);
  assert.match(text, /one \| \*\*two\*\*/);
  selected();

  // Keep the whole table mounted. Typing after it used to rebuild all 204
  // projections and flatten a long document hundreds of times per edit.
  const table = '| A | B | C | D |\n| --- | --- | --- | --- |\n' +
    '| Alpha | Beta | Gamma | Delta |\n'.repeat(50);
  text = table + '\nExample wo\trd.\n\n' + 'Long paragraph. 中文正文。\n\n'.repeat(1000);
  publish();
  view.dispatch({ selection: { anchor: table.length + 1 } });
  await new Promise(resolve => setTimeout(resolve, 60));
  const mounted = [...editor.querySelectorAll('.paraflow-table-cell-content')];
  assert.equal(mounted.length, 204);
  const from = text.indexOf('Example') + 7;
  let previous = '';
  for (const insert of ['p', 'pin', '拼']) {
    view.dispatch({
      changes: { from, to: from + previous.length, insert },
      selection: { anchor: from + insert.length }, userEvent: 'input.type.compose',
    });
    previous = insert;
    assert.ok(mounted.every(node => editor.contains(node)), 'passive cells survive composition updates');
  }
  assert.ok(text.includes('Example拼 wo\trd.'));
  assert.deepEqual(errors, []);
  console.log('Markdown table refresh passed: passive DOM, offsets, focus, grid, links, math, HTML and structure.');
} finally {
  binding.destroy();
  await w.happyDOM.close();
}
