import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { Window } from 'happy-dom';

const w = new Window({ url: 'https://paraflow.test/', settings: {
  enableJavaScriptEvaluation: true, disableCSSFileLoading: true, suppressInsecureJavaScriptEnvironmentWarning: true,
} });
const { document } = w;
document.body.innerHTML = '<main></main><aside></aside>';
document.body.dataset.resourceBase = 'https://paraflow.test/';
const core = w.eval((await fs.readFile('dist/editor-core.js', 'utf8')) + '\nParaFlowEditor;');
const source = [
  'Intro',
  '$\\newcommand{\\myvec}[1]{\\mathbf{#1}}$',
  'Body $\\myvec{x}$ and $\\Q$',
  '| vector | reference | workspace |\n| --- | --- | --- |\n| $\\myvec{x}$ | $\\eqref{power}$ | $\\workspace$ |',
  '$$\nx^2\\label{power}\n$$',
  ...[
    '\\begin{equation}x=1\\end{equation}',
    '\\begin{align}x&=1\\\\y&=2\\end{align}',
    '\\begin{aligned}x&=1\\\\y&=2\\end{aligned}',
    '\\begin{gather}x=1\\\\y=2\\end{gather}',
    '\\begin{pmatrix}x&y\\end{pmatrix}',
  ].map(tex => '$$\n'+tex+'\n$$'),
  'After $\\ref{power}$',
].join('\n\n');
const config = {
  'math.preamble': '\\newcommand{\\workspace}{A}',
  'math.numbering': 'all',
  'math.references': true,
};
core.configureAppearance('github', config);
let text = source, revision = 0;
const listeners = new Set(), errors = [];
const session = {
  snapshot: () => ({ text, editorText: text, revision, lineSeparator: '\n', editingEnabled: true }),
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  assertCanApply() {},
  requestAutomaticSave: async () => 'disabled',
  apply(changes) {
    for (const c of [...changes].reverse()) text = text.slice(0, c.from) + c.insert + text.slice(c.to);
    revision++;
    for (const fn of listeners) fn(session.snapshot());
  },
};
const onError = e => errors.push(String(e));
const main = document.querySelector('main'), aside = document.querySelector('aside');
const live = core.mount('live', main, session, onError, () => {});
const reading = core.mountReading(aside, session, onError);
const roots = [main, aside];
const tableMath = root => [...root.querySelectorAll('tbody .katex-mathml')];
function checkVector(root, variant) {
  assert.equal(root.querySelectorAll('mi[mathvariant="' + variant + '"]').length >= 2, true, root.tagName + ' body and table vector');
  assert.equal(tableMath(root)[0].querySelector('mi').getAttribute('mathvariant'), variant);
}
function checkBoth(variant, workspace) {
  assert.deepEqual(errors, []);
  for (const root of roots) {
    assert.equal(root.querySelector('.paraflow-math-error')?.textContent, undefined, root.tagName);
    assert.equal(tableMath(root).length, 3, root.tagName);
    checkVector(root, variant);
    assert.equal(tableMath(root)[1].querySelector('mtext').textContent, '(1)');
    assert.equal(tableMath(root)[2].querySelector('mi').textContent, workspace);
    assert.equal(root.querySelectorAll('.eqn-num').length,8,'all includes plain, aligned and pmatrix');
    assert.equal([...root.querySelectorAll('mtext')].at(-1).textContent, '1');
  }
}
try {
  await new Promise(resolve => setTimeout(resolve, 50));
  checkBoth('bold', 'A');
  const at = text.indexOf('mathbf');
  assert.ok(live.applyEdit({ from: at, to: at + 6, insert: 'mathbb' }, live.revision()));
  await Promise.resolve();
  checkBoth('double-struck', 'A');
  const current = text;
  const updated = { ...config, 'math.preamble': '\\newcommand{\\workspace}{B}' };
  reading.setActive(false);
  core.configureAppearance('night', updated);
  reading.setActive(true);
  checkBoth('double-struck', 'B');
  core.configureAppearance('night', { ...updated, 'math.numbering': 'ams' });
  for (const root of roots) {
    assert.equal(root.querySelectorAll('.eqn-num').length,5,'AMS numbers equation, align and gather only');
    assert.equal(tableMath(root)[1].querySelector('mtext').textContent, '(???)');
  }
  core.configureAppearance('night', { ...updated, 'math.numbering': 'none' });
  for (const root of roots) {
    assert.equal(root.querySelector('.eqn-num'), null);
    assert.equal(tableMath(root)[1].querySelector('mtext').textContent, '(???)');
  }
  core.configureAppearance('night', { ...updated, 'math.documentMacros': false });
  for (const root of roots) assert.equal(root.querySelectorAll('tbody .paraflow-math-error').length, 2);
  core.configureAppearance('github', config);
  checkBoth('double-struck', 'A');
  assert.equal(text, current);
  assert.equal(revision, 1, 'display settings never edit Markdown');
  assert.deepEqual(errors, []);
} finally {
  live.destroy();
  reading.destroy();
  await w.happyDOM.close();
}
console.log('Document math across live, table, reading and configuration changes passed');
