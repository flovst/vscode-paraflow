import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Window } from 'happy-dom';

// Compare the incremental view with a fresh parse after every edit, including
// positions used by still-mounted buttons, nested containers and math rows.
const bundle = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export { EditorView } from '@codemirror/view';
    export { createMathMarkdownSupport } from './core/markdown/mathGrammar';
    export { plainBlockChange } from './core/editor/plainBlockChange';
    export { mathBodyText } from './core/markdown/mathSource';
    export { mathLiveEnabled, createMathCommonExtension } from './core/editor/features/math/state';
    export { mathContext } from './core/editor/features/math/context';
    export { mathRenders } from './core/editor/features/math/renders';
    export { createMathPresentationExtension } from './core/editor/features/math/presentation';
    export { quoteLiveEnabled } from './core/editor/features/quote/draft';
    export { createQuoteCommonExtension } from './core/editor/features/quote/state';
    export { quoteContext } from './core/editor/features/quote/context';
    export { createQuotePresentationExtension } from './core/editor/features/quote/presentation';
    export { createStructuredListCommonExtension } from './core/editor/features/structuredList';
    export { createStructuredListPresentationExtension } from './core/editor/features/structuredList/presentation';
    export { createListFoldingLiveExtension, listFoldAnchors } from './core/editor/features/structuredList/folding';
    export { listContext } from './core/editor/features/structuredList/context';
    export { codeLiveEnabled } from './core/editor/features/codeBlock/state';
    export { codeContextState, codeContext } from './core/editor/features/codeBlock/context';
    export { tableContextState, tableContext } from './core/editor/features/table/context';
  ` },
  bundle: true, format: 'iife', globalName: 'Mixed', write: false, define: { searchIcons: '{}' },
});
const w = new Window({ settings: { enableJavaScriptEvaluation: true } });
const e = w.eval(bundle.outputFiles[0].text + '\nMixed;');
const toggles = [];
const extensions = [
  e.createMathMarkdownSupport(), e.tableContextState, e.codeLiveEnabled.of(true), e.codeContextState,
  e.createStructuredListCommonExtension(), e.createListFoldingLiveExtension(),
  e.createQuoteCommonExtension(), e.quoteLiveEnabled.of(true),
  e.mathLiveEnabled.of(true), e.createMathCommonExtension(), e.createMathPresentationExtension(),
  e.createStructuredListPresentationExtension((_view, position) => { toggles.push(position); return true; }),
  e.createQuotePresentationExtension(),
];
const mount = doc => new e.EditorView({ doc, extensions, parent: w.document.body });
function snapshot(state) {
  const math = e.mathContext(state);
  const { model: quotes, excluded } = e.quoteContext(state);
  const { model: lists, blankRuns } = e.listContext(state);
  const code = e.codeContext(state);
  for (const model of [math, quotes, lists, code]) assert.equal(model.source, state.doc);
  const ranges = [];
  for (const set of state.facet(e.EditorView.decorations)) {
    if (typeof set === 'function') continue;
    set.between(0, state.doc.length, (from, to, { spec }) => {
      ranges.push([from, to, spec.class, spec.attributes?.style, spec.widget?.constructor.name]);
    });
  }
  return {
    ranges, items: lists.items, blankRuns, rows: lists.rows, excluded,
    quotes: quotes.quotes, quoteRows: quotes.rows, opaque: quotes.opaque,
    tables: e.tableContext(state).tables, blocks: code.blocks, math: math.expressions,
    body: math.expressions.map((expr, i) => [
      e.mathBodyText(math, i),
      expr.rows.map(row => math.continuationPrefix(i, row.lineNumber)),
    ]),
    renders: e.mathRenders(state, math).map(render => [render.source, render.html]),
  };
}
const view = mount([
  'Intro $a$ with **bold** words and $b$.', '', '- [ ] task', '  - child', '',
  '> 1. parent', '>    > nested', '', '> [!note] Heading', '> Content', '',
  'Middle text', '', '> $$', '> x', '> $$', '', '- $$', '\ty', '  $$', '',
  '| a | b |', '|---|---|', '| $c$ | d |', '', '    indented', '', 'End text',
].join('\n'));
const original = e.mathContext(view.state);
assert.equal(original.expressions.length, 5);
assert.equal(e.codeContext(view.state).blocks.length, 1);
assert.equal(e.tableContext(view.state).tables.length, 1);
function edit(token, removed, insert, reuse) {
  const { state } = view;
  const text = state.doc.toString();
  assert.ok(text.includes(token), token);
  const from = text.indexOf(token) + token.length;
  const tr = state.update({ changes: { from, to: from + removed, insert }, userEvent: 'input.type' });
  assert.equal(!!e.plainBlockChange(tr), reuse, token);
  const oldRenders = e.mathRenders(state, e.mathContext(state));
  view.dispatch(tr);
  if (reuse) assert.equal(e.mathRenders(view.state, e.mathContext(view.state)), oldRenders);
  const fresh = mount(view.state.doc.toString());
  assert.deepEqual(snapshot(view.state), snapshot(fresh.state));
  fresh.destroy();
}
const check = view.contentDOM.querySelector('input[type=checkbox]');
const fold = view.contentDOM.querySelector('.paraflow-list-fold');
assert.ok(check && fold);
edit('Int', 0, '测试', true);
edit('wo', 1, '长文', true);
edit('Mid', 2, '', true);
edit('End text', 0, '中', true);
assert.equal(view.contentDOM.querySelector('input[type=checkbox]'), check);
check.click();
assert.deepEqual(toggles, [view.state.doc.toString().indexOf('[ ]')]);
fold.click();
assert.deepEqual([...e.listFoldAnchors(view.state)], [view.state.doc.toString().indexOf('- [ ]')]);
view.contentDOM.querySelector('.paraflow-list-fold').click();
edit('$a', 0, 'z', false);
edit('**bo', 0, 'z', false);
edit('task', 0, '中', false);
edit('nested', 0, 'z', false);
edit('Conte', 0, 'z', false);
edit('End', 0, ' $d$ ', false);
view.destroy();
await w.happyDOM.close();
console.log('Mixed document checks passed for incremental models, rendered math, checkboxes and folding.');
