import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Window } from 'happy-dom';

const buildResult = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export { EditorView } from '@codemirror/view';
    export { forceParsing } from '@codemirror/language';
    export { createMathMarkdownSupport } from './core/markdown/mathGrammar';
    export { mathBodyAt } from './core/markdown/mathSource';
    export { createMathCommonExtension, mathLiveEnabled, registerMathVirtualBody } from './core/editor/features/math/state';
    export { mathContext } from './core/editor/features/math/context';
    export { createMathPresentationExtension, mathPresentation } from './core/editor/features/math/presentation';
    export { codeHighlightInSource, codeLiveEnabled } from './core/editor/features/codeBlock/state';
    export { codeContextState } from './core/editor/features/codeBlock/context';
    export { createCodeBlockHighlightExtension } from './core/editor/features/codeBlock/highlight';
  ` },
  bundle: true, format: 'iife', globalName: 'Core', write: false,
});
const w = new Window({ settings: { enableJavaScriptEvaluation: true } });
const {
  EditorView, forceParsing, createMathMarkdownSupport, mathBodyAt,
  createMathCommonExtension, mathLiveEnabled, registerMathVirtualBody, mathContext,
  createMathPresentationExtension, mathPresentation, codeContextState,
  codeLiveEnabled, codeHighlightInSource, createCodeBlockHighlightExtension,
} = w.eval(buildResult.outputFiles[0].text + '\nCore;');
const markdown = createMathMarkdownSupport();

// Count work on the actual token/model arrays instead of timing a browser.
function countReads(values, read) {
  return new Proxy(values, {
    get(target, key) {
      if (typeof key === 'string' && /^\d+$/.test(key)) read();
      return Reflect.get(target, key);
    },
  });
}

function mount(doc, ...extensions) {
  const view = new EditorView({ parent: w.document.body, doc, extensions: [markdown, ...extensions] });
  // CodeMirror can finish parsing in an idle callback. Measure token reuse
  // on a parsed document even when the initial synchronous budget ran out.
  assert.ok(forceParsing(view, doc.length, 2000), 'parse the complete fixture');
  return view;
}

for (const [fragment, expectedReads, node] of [
  ['ordinary prose', 0, 'Paragraph'],
  ['$x$', 0, 'MathInline'],
  ['$$\nx\n$$', 1, 'MathBlock'],
  ['%%\ncomment\n%%', 1, 'ObsidianCommentBlock'],
]) {
  const text = 'plain\n\n'.repeat(100) + fragment + '\n\n' + fragment;
  let reads = 0;
  const tree = markdown.language.parser.parse({
    length: text.length,
    lineChunks: false,
    chunk: from => text.slice(from, from + 80),
    read(from, to) {
      if (from === 0 && to === text.length) reads++;
      return text.slice(from, to);
    },
  });
  assert.ok(tree.toString().includes(node), fragment);
  assert.equal(reads, expectedReads, 'full lookahead reads for ' + fragment);
}

const highlight = createCodeBlockHighlightExtension();
for (const mode of [codeLiveEnabled, codeHighlightInSource]) {
  const top = '  ~~~js\n\t/* first\n\t\n\tlast */ const x = 1;\n  ~~~\n\n';
  const bottom = '~~~js\nlet distant = 2;\n~~~';
  const doc = top + 'paragraph\n\n'.repeat(300) + bottom;
  const view = mount(doc, mode.of(true), codeContextState, highlight);
  const plugin = view.plugin(highlight[0]);
  assert.equal(view.contentDOM.querySelector('.paraflow-code-token-keyword')?.textContent, 'const');
  function coloredSource() {
    const parts = [];
    plugin.colors.decorations.between(0, doc.length, (from, to) => {
      parts.push(doc.slice(from, to));
    });
    return parts;
  }
  const upperMarks = ['/* first', 'last */', 'const', '=', '1', ';'];
  const lowerMarks = ['let', '=', '2', ';'];
  assert.deepEqual(coloredSource(), upperMarks);
  assert.equal(plugin.colors.payloads.get('js').size, 1, 'offscreen code is not parsed');
  // Happy DOM has no layout engine. Send the same view plugin a viewport change.
  const { state } = view;
  const scroll = (...visibleRanges) => plugin.update({
    view: { state, visibleRanges }, state, startState: state, viewportChanged: true,
  });
  const first = { from: 0, to: 10 };
  const last = { from: doc.length - 10, to: doc.length };
  scroll(last);
  assert.deepEqual(coloredSource(), lowerMarks);
  scroll(first, { from: 20, to: 30 }, last);
  assert.deepEqual(coloredSource(), [...upperMarks, ...lowerMarks], 'split ranges do not duplicate a block');
  view.destroy();
}

{
  const doc = 'intro\n\n~~~js\n' + 'const x = 1;\n'.repeat(500) + '~~~';
  const view = mount(doc, codeLiveEnabled.of(true), codeContextState, highlight);
  const plugin = view.plugin(highlight[0]);
  const cache = plugin.colors.payloads.get('js');
  const [[body, tokens]] = cache;
  let reads = 0;
  cache.set(body, countReads(tokens, () => reads++));
  view.dispatch({ changes: { from: 1, insert: 'a' } });
  assert.equal(plugin.colors.decorations.size, tokens.length);
  assert.ok(reads > 0 && reads < 4 * tokens.length, 'reuse cached tokens in one pass');
  view.destroy();
}

{
  const doc = 'prose\n\n' + '$$\nx\n$$\n\n'.repeat(128);
  const view = mount(doc, mathLiveEnabled.of(true), createMathCommonExtension(), createMathPresentationExtension());
  view.focus();
  const model = mathContext(view.state);
  let reads = 0;
  model.expressions = countReads(model.expressions, () => reads++);
  const moved = view.state.update({ selection: { anchor: 2 } }).state;
  assert.equal(moved.field(mathPresentation).active.length, 0);
  assert.ok(reads > 0 && reads < 50, 'navigation, virtual body and presentation skip unrelated expressions');
  reads = 0;
  assert.equal(mathBodyAt(model, doc.lastIndexOf('x')).expression, 127);
  assert.ok(reads < 16, 'lookup near the end is logarithmic');
  view.destroy();
}

{
  const doc = 'prose $one$ and $two$\n\n$$\nx\ny\n$$\n\n- $$\n\tz\n  $$\n\n$$\n$$';
  const view = mount(doc, mathLiveEnabled.of(true), createMathCommonExtension(), createMathPresentationExtension());
  view.focus();
  function active(anchor, head = anchor, effects = []) {
    const next = view.state.update({ selection: { anchor, head }, effects }).state;
    return [...next.field(mathPresentation).active];
  }
  const opening = doc.indexOf('$one$');
  const x = doc.indexOf('\nx') + 1;
  assert.deepEqual(active(opening), [0]);
  assert.deepEqual(active(opening + 5), [0]);
  assert.deepEqual(active(doc.indexOf('two'), opening), [0, 1], 'reverse selection stays ordered');
  assert.deepEqual(active(x, x + 3), [2], 'both endpoints inside a display body');
  assert.deepEqual(active(0, x), [], 'a selection crossing a fence does not activate it');
  assert.deepEqual(active(doc.indexOf('\t')), [3], 'partial tab belongs to the math row');
  const empty = doc.lastIndexOf('$$\n$$') + 2;
  assert.deepEqual(active(empty, empty, registerMathVirtualBody.of(empty)), [4]);
  view.destroy();
}

await w.happyDOM.close();
console.log('Code highlighting and math performance checks passed.');
