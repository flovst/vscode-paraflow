import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
const window = new Window({ url:'https://paraflow.test/', settings:{enableJavaScriptEvaluation:true,disableCSSFileLoading:true} });
const document=window.document; document.body.innerHTML='<main id="editor"></main>'; document.body.dataset.resourceBase='https://paraflow.test/';
const core=window.eval(await fs.readFile('dist/editor-core.js','utf8')+'\nParaFlowEditor;');
let text='# Reading\n\n**Bold** $x^2$\n\n- [ ] Task\n\n| A | B |\n| --- | --- |\n| CellNeedle | 中文 |\n\n<table><tr><td>HTML cell</td></tr></table>\n\n```js\nconst CodeNeedle = 1;\n```\n\n[Target](target.md)\n\n![image](image.svg)\n\n> [!note]- Folded\n> FoldedNeedle\n\n<!-- HiddenNeedle -->\n\n'+ 'Long paragraph\n\n'.repeat(1500)+'OffscreenNeedle';
let revision=0, applies=0; const listeners=new Set(); const errors=[],links=[];
const session={snapshot:()=>({editorText:text,text,revision,editingEnabled:false}),subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn)},apply:()=>applies++,assertCanApply:()=>{throw Error('read only')},requestAutomaticSave:async()=>'disabled'};
const binding=core.mountReading(document.querySelector('#editor'),session,e=>errors.push(String(e)),()=>{},href=>links.push(href));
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
binding.toggleFind(); const field=document.querySelector('input[type=search]');
for(const needle of ['CellNeedle','CodeNeedle','FoldedNeedle','HiddenNeedle','OffscreenNeedle']) { field.value=needle;field.dispatchEvent(new window.Event('input',{bubbles:true}));assert.equal(text.slice(binding.viewState().selection.anchor,binding.viewState().selection.head),needle);assert.ok(!document.querySelector('.reading-search-source').hidden); }
assert.ok(document.querySelector('[role=status]').textContent.includes('1'));
text+='\nOffscreenNeedle';revision++;listeners.forEach(fn=>fn(session.snapshot()));assert.ok(document.querySelector('[role=status]').textContent.includes('2'));
const range=document.createRange();range.selectNodeContents(document.querySelector('article strong'));document.getSelection().removeAllRanges();document.getSelection().addRange(range);assert.equal(binding.selectionText(),'Bold');
binding.destroy();assert.equal(listeners.size,0);assert.equal(document.querySelector('.paraflow-reading'),null);assert.deepEqual(errors,[]);
console.log('Reading view: upstream rendering, immutable input/task/edit paths, full-source hidden/offscreen search, links and selection passed.');
await window.happyDOM.close();
