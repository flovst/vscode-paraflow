import assert from 'node:assert/strict';
import { build } from 'esbuild';

// Bundle a single CodeMirror instance with the same Markdown grammar as the editor.
const bundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
      export { EditorState } from '@codemirror/state';
      export { createMathMarkdownSupport } from './core/markdown/mathGrammar';
      export { createStructuredListStateExtension, registerCreatedListBodies } from './core/editor/features/structuredList/state';
      export { listContextState, listContext, listBodyRowAt } from './core/editor/features/structuredList/context';
      export { listBodyAt } from './core/editor/features/structuredList/sourceModel';
      export { runListNavigation, listSelectionFilter } from './core/editor/features/structuredList/navigation';
    `,
  },
  bundle: true, format: 'iife', globalName: 'Lists', write: false,
});
const {
  EditorState, createMathMarkdownSupport, createStructuredListStateExtension,
  registerCreatedListBodies, listContextState, listContext, listBodyRowAt,
  listBodyAt, runListNavigation, listSelectionFilter,
} = new Function(bundle.outputFiles[0].text + '\nreturn Lists;')();
const extensions = [
  createMathMarkdownSupport(), createStructuredListStateExtension(),
  listContextState, EditorState.transactionFilter.of(listSelectionFilter),
];
const create = (doc) => EditorState.create({ doc, extensions });

function snapshot(state) {
  const { tree, model, rows, blankRuns, createdBodies, excluded } = listContext(state);
  const { source, containerLine, ...facts } = model;
  assert.equal(source, state.doc);
  assert.equal(tree.length, state.doc.length);
  return {
    facts, rows, blankRuns, createdBodies, excluded,
    origins: model.items.map((item, i) => [
      containerLine(i, item.lineNumber), containerLine(i, source.lines),
    ]),
  };
}

function edit(state, changes) {
  const next = state.update({ changes, userEvent: 'input.type' }).state;
  assert.deepEqual(snapshot(next), snapshot(create(next.doc.toString())));
  const context = listContext(next);
  for (let at = 0; at <= next.doc.length; at++) {
    const line = next.doc.lineAt(at);
    const row = context.rows.find(r => r.line.from === line.from);
    const body = context.model.rows.find(r =>
      r.lineNumber === line.number && r.body.from <= at && at <= r.body.to);
    assert.equal(listBodyRowAt(context, at), row ?? null);
    assert.equal(listBodyAt(context.model, at), body ?? null);
  }
  return next;
}

let state = create([
  'Introduction', '', '- [x] task', '  - 子项', '', '  - next', '',
  '中间段落', '', '> 3. first', '>    - child', '> 4. second', '',
  '- code', '', '  ~~~', '  x', '  ~~~', '', '  after', '',
  '- \u200bdelimiter', '', '$$', 'abc', '$$', '', 'Closing',
].join('\n'));
const original = listContext(state);
assert.ok(original.blankRuns.length && original.model.opaque.length);
state = edit(state, { from: state.doc.length, insert: '文字' });
const tail = listContext(state);
for (const key of ['items', 'groups', 'opaque', 'rows', 'foldableItems'])
  assert.equal(tail.model[key], original.model[key], key);
assert.equal(tail.blankRuns, original.blankRuns);
const middle = state.doc.toString().indexOf('间');
state = edit(state, { from: middle, insert: '段' });
assert.equal(listContext(state).model.items[0], original.model.items[0]);
assert.equal(listContext(state).model.foldableItems, original.model.foldableItems);
state = edit(state, { from: middle, to: middle + 1, insert: '' });
state = edit(state, { from: 3, insert: 'abc' });
const shifted = listContext(state);
state = edit(state, { from: 3, to: 6, insert: '新文字' });
assert.equal(listContext(state).model.items, shifted.model.items);

// Even a single letter deletion can turn prose into an ordered list.
const prose = create('1x. text\n\n- other');
assert.equal(listContext(edit(prose, { from: 1, to: 2 })).model.items.length, 2);
state = edit(state, { from: 2, insert: '\n- added' });
state = edit(state, { from: state.doc.toString().indexOf('子项') + 1, insert: '新' });
state = edit(state, { from: state.doc.toString().indexOf('abc') + 1, insert: 'y' });
state = edit(state, [{ from: 1, insert: 'p' }, { from: state.doc.length, insert: 'q' }]);

// An explicit empty continuation is transaction metadata absent from a plain parse.
function withEmptyBody(doc) {
  const base = create(doc);
  const line = base.doc.line(4);
  const body = {
    lineFrom: line.from, bodyFrom: line.to,
    ownerFrom: base.doc.line(3).from, kind: 'continuation',
  };
  return base.update({ effects: registerCreatedListBodies.of([body]) }).state;
}
const empty = withEmptyBody('Intro\n\n- first\n  ');
assert.equal(listContext(empty).createdBodies.length, 1);
const moved = empty.update({ changes: { from: 1, insert: '中' } }).state;
assert.deepEqual(snapshot(moved), snapshot(withEmptyBody(moved.doc.toString())));

// A folded separator still directs the caret to the item on the requested side.
const gap = edit(create('Intro\n\n- first\n\n- next'), { from: 2, insert: '文字' });
const select = (state, anchor) => state.update({ selection: { anchor } }).state;
const forward = select(gap, gap.doc.line(4).from);
assert.equal(forward.selection.main.head, gap.doc.line(5).from + 2);
const backward = select(forward, gap.doc.line(4).from);
assert.equal(backward.selection.main.head, gap.doc.line(3).to);

// Ordinary horizontal navigation and list-free documents avoid view measurement.
const inside = select(create('Ordinary\n\n- item'), 3);
for (const direction of ['left', 'right'])
  assert.equal(runListNavigation({ state: inside }, direction), false);
assert.equal(runListNavigation({ state: create('Plain') }, 'down'), false);
console.log('Incremental list context and navigation passed');
