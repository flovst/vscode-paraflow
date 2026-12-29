import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
const window = new Window({ url:'https://paraflow.test/', settings:{enableJavaScriptEvaluation:true,disableCSSFileLoading:true} });
const document=window.document; document.body.innerHTML='<main id="editor"></main>'; document.body.dataset.resourceBase='https://paraflow.test/';
const core=window.eval(await fs.readFile('dist/editor-core.js','utf8')+'\nParaFlowEditor;');
let text='# Reading\n\n**Bold** $x^2$\n\n- [ ] Task\n\n| A | B |\n| --- | --- |\n| CellNeedle | 中文 |\n\n<table><tr><td>HTML cell</td></tr></table>\n\n```js\nconst CodeNeedle = 1;\n```\n\n[Target](target.md)\n\n![image](image.svg)\n\n> [!note]- Folded\n> FoldedNeedle\n\n<!-- HiddenNeedle -->\n\n'+ 'Long paragraph\n\n'.repeat(1500)+'OffscreenNeedle';
text += '\n\n' + [
  '[space](#A%20B) [second](#a-b-1) [case](#Title) [chinese](#公式%201) [id](#user-content-title)',
  '[missing](#Missing) [block](#^Title) [empty](#) [invalid](#%ZZ)',
  '[cross](a%2520b%23c.md#公式%201) [reference][ref] [external](https://example.org/a%20b#A%20B)',
  '[ref]: notes/a%20b.md#Part%202',
  '## A B', '## A B', '## Title', '## 公式 1',
  '中文💡 [Repeat](Repeat.md) and **Repeat**', 'Plain Plain',
  '## user-content-title', '## user-content-fn-note',
  'Footnotes[^note] and [^中文]', '[^note]: First', '[^中文]: Second',
].join('\n\n');
let revision=0, applies=0; const listeners=new Set(); const errors=[],links=[];
const session={snapshot:()=>({editorText:text,text,revision,editingEnabled:false}),subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn)},apply:()=>applies++,assertCanApply:()=>{throw Error('read only')},requestAutomaticSave:async()=>'disabled'};
const binding=core.mountReading(document.querySelector('#editor'),session,e=>errors.push(String(e)),()=>{},href=>links.push(href));
const card=document.querySelector('.paraflow-reading-callout');
assert.ok(card.querySelector('.paraflow-reading-callout-icon-slot svg'), 'reading uses the same Callout icon');
for (const style of ['obsidian','default']) {
  core.configureAppearance('github',{'editing.calloutStyle':style});
  assert.equal(card.closest('article').dataset.paraflowCalloutStyle,style);
}
assert.ok(document.querySelector('article strong')); assert.ok(document.querySelector('article .katex'));
assert.ok(document.querySelector('pre.paraflow-reading-code .paraflow-code-token-keyword'), 'reading uses the core syntax highlighter');
assert.equal(document.querySelector('pre.paraflow-reading-code code').textContent, 'const CodeNeedle = 1;', 'copy payload has no artificial blank row');
assert.ok(document.querySelector('.paraflow-reading-standalone-image'), 'standalone image uses shared centered layout');
assert.ok(document.querySelector('article table')); assert.ok(document.querySelector('article pre'));
assert.equal(document.querySelectorAll('[contenteditable="true"]').length,0);
assert.ok(document.querySelector('img').src.endsWith('image.svg'));
for(const input of document.querySelectorAll('article input')) { assert.equal(input.disabled,true); input.click(); }
for(const name of ['beforeinput','paste','drop','cut','dragstart']) { const e=new window.Event(name,{bubbles:true,cancelable:true}); document.querySelector('article').dispatchEvent(e); assert.equal(e.defaultPrevented,true); }
assert.equal(applies,0); assert.equal(binding.applyEdit({from:0,to:0,insert:'bad'}),false);
document.querySelector('article a').click(); assert.deepEqual(links,['target.md']);
const article = document.querySelector('article');
const byLabel = new Map([...article.querySelectorAll('a')].map(a => [a.textContent, a]));
const scrolled = [];
for (const target of article.querySelectorAll('[id]')) target.scrollIntoView = () => scrolled.push(target.id);
for (const [label, expected] of [
  ['space', 'user-content-a-b'], ['second', 'user-content-a-b-1'], ['case', 'user-content-title'],
  ['chinese', 'user-content-公式-1'], ['id', 'user-content-title'],
]) {
  byLabel.get(label).click();
  assert.deepEqual(scrolled.splice(0), [expected], label);
}
for (const a of article.querySelectorAll('[data-footnote-ref], [data-footnote-backref]')) a.click();
const encoded = encodeURIComponent('中文');
assert.deepEqual(scrolled.splice(0), [
  'user-content-fn-note', 'user-content-fn-' + encoded,
  'user-content-fnref-note', 'user-content-fnref-' + encoded,
]);
for (const label of ['missing', 'block', 'empty']) byLabel.get(label).click();
assert.deepEqual(scrolled, []);
assert.ok(!byLabel.has('invalid'));
for (const label of ['cross', 'reference', 'external']) byLabel.get(label).click();
assert.deepEqual(links, ['target.md', 'a%2520b%23c.md#' + encodeURIComponent('公式 1'), 'notes/a%20b.md#Part%202', 'https://example.org/a%20b#A%20B']);
for (const [anchor, word, visible] of [
  [text.indexOf('Repeat'), 'Repeat', true], [text.indexOf('Repeat.md'), 'Repeat', false],
  [text.lastIndexOf('Repeat'), 'Repeat', true], [text.lastIndexOf('Plain'), 'Plain', true],
  [text.indexOf('HiddenNeedle'), 'HiddenNeedle', false],
]) {
  const target = {anchor, head: anchor + word.length};
  binding.revealSourceRange(target);
  assert.deepEqual(binding.viewState().selection, target);
  assert.equal(document.querySelector('.reading-search-source').hidden, visible, word + ' source excerpt');
  const mark = document.querySelector('.paraflow-source-hit');
  assert.equal(mark?.textContent, word);
  if (word === 'Plain') assert.equal(mark.previousSibling.textContent, 'Plain ');
  if (visible && word === 'Repeat') assert.equal(mark.parentElement.tagName, anchor === text.indexOf('Repeat') ? 'A' : 'STRONG');
  binding.revealSourceRange(0);
  assert.deepEqual(binding.viewState().selection, target, 'preview preserves reading selection');
}
document.querySelector('.paraflow-reading').dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape'}));
assert.ok(document.querySelector('.reading-search-source').hidden);
assert.equal(article.querySelector('mark.paraflow-source-hit'), null);
assert.equal(applies, 0);
const findKey = (target, shiftKey) => target.dispatchEvent(new window.KeyboardEvent('keydown', {
  key: 'f', code: 'KeyF', keyCode: 70, ctrlKey: true, shiftKey, bubbles: true, cancelable: true,
}));
assert.equal(findKey(article, true), true, 'workspace search stays with VS Code');
assert.equal(document.querySelector('.paraflow-document-search').hidden, true);
assert.equal(findKey(article, false), false, 'Ctrl+F opens document search');
assert.equal(document.querySelector('.paraflow-document-search').hidden, false);
const field=document.querySelector('input[type=search]');
for(const needle of ['CellNeedle','CodeNeedle','FoldedNeedle','HiddenNeedle','OffscreenNeedle']) { field.value=needle;field.dispatchEvent(new window.Event('input',{bubbles:true}));assert.equal(text.slice(binding.viewState().selection.anchor,binding.viewState().selection.head),needle);assert.ok(!document.querySelector('.reading-search-source').hidden); }
assert.ok(document.querySelector('[role=status]').textContent.includes('1'));
text+='\nOffscreenNeedle';revision++;listeners.forEach(fn=>fn(session.snapshot()));assert.ok(document.querySelector('[role=status]').textContent.includes('2'));
const range=document.createRange();range.selectNodeContents(document.querySelector('article strong'));document.getSelection().removeAllRanges();document.getSelection().addRange(range);assert.equal(binding.selectionText(),'Bold');
binding.destroy();assert.equal(listeners.size,0);assert.equal(document.querySelector('.paraflow-reading'),null);assert.deepEqual(errors,[]);
console.log('Reading view: upstream rendering, immutable input/task/edit paths, full-source hidden/offscreen search, links and selection passed.');
await window.happyDOM.close();
