import assert from 'node:assert/strict';
import { runInThisContext } from 'node:vm';
import { build } from 'esbuild';

// Exercise the production grammar and state fields without constructing a Webview.
const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export { EditorState, EditorSelection } from '@codemirror/state';
    export { EditorView } from '@codemirror/view';
    export { ensureSyntaxTree } from '@codemirror/language';
    export { createMathMarkdownSupport } from './core/markdown/mathGrammar';
    export {
      createParagraphStateExtension, createParagraphPresentationExtension, paragraphRuns,
      paragraphMapping, runParagraphNavigation, runParagraphDelete, registerEmptyBody,
    } from './core/editor/features/paragraph';
    export {
      createHeadingProjectionExtension, headingState, normalizeHeadingCaret,
    } from './core/editor/features/heading/projection';
  ` },
  bundle: true, format: 'iife', globalName: 'ParagraphProbe', write: false,
});
const {
  EditorState, EditorSelection, EditorView, ensureSyntaxTree, createMathMarkdownSupport,
  createParagraphStateExtension, createParagraphPresentationExtension, paragraphRuns,
  paragraphMapping, runParagraphNavigation, runParagraphDelete, registerEmptyBody,
  createHeadingProjectionExtension, headingState, normalizeHeadingCaret,
} = runInThisContext('(() => {' + outputFiles[0].text + '\nreturn ParagraphProbe; })()');
const extensions = [
  createMathMarkdownSupport(), createParagraphStateExtension(),
  createParagraphPresentationExtension(), createHeadingProjectionExtension(),
];
function create(doc) {
  const state = EditorState.create({ doc, extensions });
  assert.ok(ensureSyntaxTree(state, doc.length, 1500));
  // Publish a completed background parse, including on long inputs.
  return state.update({}).state;
}
function decorations(state) {
  const ranges = [];
  for (const set of state.facet(EditorView.decorations)) {
    if (typeof set === 'function') continue;
    set.between(0, state.doc.length, (from, to, value) => {
      const spec = value.spec;
      ranges.push([from, to, spec.class ?? spec.attributes?.class ?? spec.widget?.constructor.name ?? 'replace']);
    });
  }
  return ranges;
}
function compareWithRebuild(actual) {
  // Long input may have hit CM's synchronous parse budget on this edit.
  assert.ok(ensureSyntaxTree(actual, actual.doc.length, 1500));
  actual = actual.update({}).state;
  const expected = create(actual.doc.toString());
  assert.deepEqual(paragraphRuns(actual), paragraphRuns(expected));
  assert.deepEqual(actual.field(headingState).headings, expected.field(headingState).headings);
  assert.deepEqual(decorations(actual), decorations(expected));
}

const initial = '\n# First\n\nA sentence.\n\n\n\nSecond body here\n\nTitleName\n===\n\n# Other\n\nFinal text\n\n';
const state = create(initial);
for (const [token, removed, insert] of [
  ['Fir', 0, '中'], ['sent', 0, 'a'], ['sent', 2, ''], ['Sec', 2, '你好'],
  ['Title', 2, '字'], ['TitleName', 0, '字'], ['Other', 0, 'é'], ['Final text', 0, 'xx'],
]) {
  const from = initial.indexOf(token) + token.length;
  const tr = state.update({
    changes: { from, to: from + removed, insert }, selection: { anchor: from + insert.length },
    userEvent: insert ? 'input.type' : 'delete.backward',
  });
  assert.ok(paragraphMapping(tr), token);
  assert.equal(paragraphRuns(tr.state)[0], paragraphRuns(state)[0], 'reuse the leading run');
  if (insert.length === removed) {
    assert.equal(paragraphRuns(tr.state), paragraphRuns(state));
    assert.equal(tr.state.field(headingState), state.field(headingState));
  }
  compareWithRebuild(tr.state);
}

// Grammar changes, nested syntax and explicit empty rows must retain their own rules.
for (const [doc, where, removed, insert] of [
  ['abc\n\ndef', 1, 0, '\n\n'], ['1a. item\n\nbody', 1, 1, ''],
  ['# Head\n\ntext', 0, 2, ''], ['Text\n===\n\nrest', 5, 3, '---'],
  ['+ item\n  inside\n\nend', 10, 0, 'a'], ['~~~\ncode\n~~~\n\nend', 6, 0, 'a'],
  ['> first\ninside\n\nend', 10, 0, 'a'], ['$$\nformula\n$$\n\nend', 6, 0, 'a'],
]) {
  const before = create(doc);
  const tr = before.update({ changes: { from: where, to: where + removed, insert } });
  assert.equal(paragraphMapping(tr), null, doc);
  compareWithRebuild(tr.state);
}
const withEmpty = create('first\n\nlast').update({ effects: registerEmptyBody.of(6) }).state;
const shifted = withEmpty.update({ changes: { from: 2, insert: '字' }, userEvent: 'input.type' });
assert.equal(paragraphMapping(shifted), null);
assert.deepEqual(paragraphRuns(shifted.state)[0].editableAnchors, [7]);

// Check indexed lookups on both edges of a heading and a folded blank run.
const doc = 'abc\n\n## Heading ###\n\n\n\nend';
const nav = create(doc);
const quoted = '> [!tip] Note\n> ## Heading';
assert.equal(normalizeHeadingCaret(create(quoted), quoted.lastIndexOf('>'), 1), quoted.indexOf('Heading'));
const content = doc.indexOf('Heading'), closing = doc.indexOf(' ###'), end = doc.indexOf('end');
assert.equal(normalizeHeadingCaret(nav, doc.indexOf('##'), 1), content);
assert.equal(normalizeHeadingCaret(nav, closing + 1, -1), closing);
for (const [head, operation, expected, hit] of [
  [1, 'left', null], [3, 'right', content], [content, 'left', 3],
  [closing, 'right', end - 2], [end, 'left', end - 2],
  [1, 'down', content, 4], [end, 'up', end - 2, end - 1],
  [end - 2, 'backspace', closing], [end - 2, 'delete', end - 2],
]) {
  let target = null;
  const view = {
    state: nav.update({ selection: { anchor: head } }).state,
    moveVertically() { return EditorSelection.cursor(hit); },
    dispatch(spec) { target = spec.selection.main.head; },
  };
  if (operation === 'delete' || operation === 'backspace') runParagraphDelete(view, operation);
  else runParagraphNavigation(view, operation);
  assert.equal(target, expected, operation + ' at ' + head);
}

// Use object identity as the regression gate. Timings are informative on shared runners.
const source = Array.from({ length: 750 }, (_, i) =>
  '## Chapter ' + i + '\n\nA sentence about writing and testing long texts.\n\n').join('');
const long = create(source);
const from = source.indexOf('sentence', source.length / 2) + 3;
let reused = 0;
const timings = [];
for (let i = 0; i < 12; i++) {
  const start = performance.now();
  const next = long.update({
    changes: { from, insert: '文' }, selection: { anchor: from + 1 }, userEvent: 'input.type.compose',
  }).state;
  timings.push(performance.now() - start);
  if (paragraphRuns(next)[0] === paragraphRuns(long)[0] &&
      next.field(headingState).headings[0] === long.field(headingState).headings[0]) reused++;
  if (i === 11) compareWithRebuild(next);
}
assert.ok(reused > 0, 'long document never reused its unchanged prefix');
console.log('Paragraph/heading checks passed', {
  length: source.length, reused, samples: timings.length,
  medianMs: timings.sort((a, b) => a - b)[6].toFixed(2),
});
