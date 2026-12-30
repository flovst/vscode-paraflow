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
  w.ParaFlowMathJax = w.eval((await fs.readFile('dist/mathjax.js','utf8')) + '\nParaFlowMathJax;');
  const glyphs = el => [...el.querySelectorAll('[data-c], text')].map(g => g.hasAttribute('data-c')
    ? String.fromCodePoint(parseInt(g.getAttribute('data-c'),16)) : g.textContent).join('');
  for (const [numbering,count] of [['ams',5], ['none',0], ['all',8]]) {
    core.configureAppearance('night', { ...updated, 'math.engine':'mathjax', 'math.numbering':numbering });
    for (const root of roots) {
      assert.equal(root.querySelector('.paraflow-math-error')?.textContent, undefined, root.tagName);
      assert.equal(root.querySelectorAll('[data-mml-node="mlabeledtr"]').length,count,root.tagName+' '+numbering);
      const cells=[...root.querySelectorAll('tbody mjx-container')];
      assert.equal(cells.length,3);
      assert.equal(glyphs(cells[0]),'𝕩');
      assert.equal(glyphs(cells[1]),count===8?'(1)':'(???)');
      assert.equal(glyphs(cells[2]).normalize('NFKC'),'B');
      assert.equal(root.querySelector('mjx-container a[href]'),null);
    }
  }
  const formulas = [
    {source:'\\ref{later}',display:false},
    {source:'\\newcommand{\\local}{E}\\undefinedXYZ',display:false},
    {source:'\\local',display:false},
    {source:'a=b\\tag{T}\\label{later}',display:true},
  ];
  const options={numbering:'ams',documentMacros:true,extendedCommands:true,references:true,preamble:''};
  const shortcuts=['\\Q\\subset\\R','\\natnums,\\Complex,\\larr,\\Alpha','\\coppa,\\euro,\\Digamma,\\textvisiblespace',
    '\\vline,\\dashint,\\ddashint,\\ointctrclockwise,\\varointclockwise','\\unicodeInt{x222B}','\\pagecolor{red}x']
    .map(source=>({source,display:false}));
  const enabled=w.ParaFlowMathJax.render(shortcuts,options);
  assert.deepEqual(Array.from(enabled.values,item=>item.error),shortcuts.map(()=>null));
  assert.ok(w.ParaFlowMathJax.render(shortcuts,{...options,extendedCommands:false}).values[0].error);
  const sequence=w.ParaFlowMathJax.render(formulas,options);
  assert.ok(sequence.values[1].error && sequence.values[2].error,'a failing formula cannot publish macros');
  const sample=document.createElement('span');
  sample.innerHTML=sequence.values[0].html;
  assert.equal(glyphs(sample),'T','forward reference to a later manual tag');
  assert.equal(w.ParaFlowMathJax.render(formulas,options,sequence),sequence,'reuse untouched formulas');
  sample.innerHTML=w.ParaFlowMathJax.render(formulas,{...options,references:false}).values[0].html;
  assert.equal(glyphs(sample),'???','disabling references preserves the placeholder');
  core.configureAppearance('night',{ ...config, 'math.engine':'mathjax','math.documentMacros':false });
  for(const root of roots) assert.equal(root.querySelectorAll('tbody .paraflow-math-error').length,2);
  core.configureAppearance('github', config);
  checkBoth('double-struck', 'A');
  // A tooltip measurement queued in LivePreview can run in SourceMode.
  await live.focus();
  const caret = text.indexOf('myvec{x}');
  live.restoreViewState({ ...live.viewState(), selection: { anchor: caret, head: caret } });
  live.setMode('source');
  // CodeMirror reports failed frame callbacks to the window console.
  const report = w.console.error;
  w.console.error = onError;
  await new Promise(resolve => w.requestAnimationFrame(resolve));
  w.console.error = report;
  assert.deepEqual(errors, [], 'detached math tools must not read LivePreview fields');
  live.setMode('live');
  assert.equal(text, current);
  assert.equal(revision, 1, 'display settings never edit Markdown');
  assert.deepEqual(errors, []);
} finally {
  live.destroy();
  reading.destroy();
  await w.happyDOM.close();
}
console.log('Document math across live, table, reading and configuration changes passed');
