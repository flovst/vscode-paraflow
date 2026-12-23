import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Window } from 'happy-dom';

const w = new Window({ settings: { enableJavaScriptEvaluation: true } });
w.document.body.innerHTML = '<main id="editor"></main><div id="conflict"><button id="reload"></button><button id="recover"></button><button id="compare"></button></div>';
const sent = [], applied = [];
let session;
w.acquireVsCodeApi = () => ({ getState() {}, setState() {}, postMessage(message) { sent.push(message); } });
w.ParaFlowEditor = {
  transfers: { connect() {}, async settled() {} },
  configureAppearance(theme, settings) { applied.push([theme, settings?.['appearance.fontSize']]); },
  mount(mode, parent, editorSession) {
    session = editorSession;
    return { whenInputSettled() {}, viewState: () => ({ selection: { anchor: 1, head: 1 } }) };
  },
};
const bundle = await build({ entryPoints: ['src/webview/main.ts'], bundle: true, format: 'iife', write: false });
w.eval(bundle.outputFiles[0].text);
const send = data => w.dispatchEvent(new w.MessageEvent('message', { data }));
const appearance = (theme, size) => send({ type: 'appearance', theme, settings: { theme, 'appearance.fontSize': size } });
const compose = type => w.document.querySelector('#editor').dispatchEvent(new w.CompositionEvent(type, { bubbles: true }));
const tick = () => new Promise(resolve => setImmediate(resolve));

send({ type: 'snapshot', version: 1, text: 'A' });
compose('compositionstart');
appearance('night', 16);
session.apply([{ from: 1, to: 1, insert: '你' }]);
compose('compositionend');
await tick();
const edit = sent.find(message => message.type === 'edit');
assert.equal(edit.insert, '你');
// The host may send more settings before acknowledging the committed text.
appearance('github', 18);
appearance('github', 20);
assert.deepEqual(applied, [['vscode', undefined]]);
send({ type: 'snapshot', version: 2, text: 'A你', ack: edit.id });
await tick();
assert.deepEqual(applied, [['vscode', undefined], ['github', 20]]);
assert.equal(session.snapshot().editorText, 'A你');
assert.equal(sent.filter(message => message.type === 'edit').length, 1);
appearance('github', 20);
appearance('night', 17);
assert.deepEqual(applied, [['vscode', undefined], ['github', 20], ['night', 17]]);
assert.deepEqual(sent.filter(message => message.type === 'error'), []);
await w.happyDOM.close();

// Reuse the real theme Webview markup. Reopening from another root must
// retarget the same panel, and a slider drag commits only on change.
const written = [], updates = [];
let owner = 'one', receive, loads=0, html;
const panel = {reveal(){},onDidDispose(){},webview:{
  set html(value){html=value;loads++}, onDidReceiveMessage(f){receive=f},
  postMessage(message){updates.push(message);return true},
}};
const host = {
  env:{language:'zh-cn'}, ViewColumn:{Active:1}, ConfigurationTarget:{WorkspaceFolder:5},
  window:{createWebviewPanel:()=>panel,activeColorTheme:{kind:2}},ColorThemeKind:{Dark:2,HighContrast:3},
  workspace:{workspaceFile:{},getConfiguration:(_,doc)=>({
    get:(key,fallback)=>key==='appearance.editorZoom'?107:fallback,inspect:()=>({workspaceFolderValue:100}),
    update:async(key,value,scope)=>{written.push([doc,key,value,scope])},
  })},
};
const themeBundle = await build({entryPoints:['src/extension/theme-manager.ts'],bundle:true,format:'cjs',external:['vscode'],write:false});
const module={exports:{}};
new Function('module','require',themeBundle.outputFiles[0].text)(module,()=>host);
const manager=new module.exports.ThemeManager(()=>owner);
manager.open();
const themeWindow=new Window({settings:{enableJavaScriptEvaluation:true,suppressInsecureJavaScriptEnvironmentWarning:true}});
const doc=themeWindow.document;
doc.documentElement.innerHTML=html;
const zoom=doc.querySelector('main input[type=range]');
assert.ok(zoom && doc.querySelector('main #accent'),'all controls share the centered container');
assert.equal(doc.querySelectorAll('main [data-theme]').length,6);
assert.equal(doc.querySelectorAll('[data-theme="github"] svg').length,2);
assert.equal(doc.querySelectorAll('[data-theme="night"] svg').length,1);
themeWindow.acquireVsCodeApi=()=>({postMessage:m=>receive(m)});
themeWindow.eval(doc.querySelector('script').textContent);
themeWindow.dispatchEvent(new themeWindow.MessageEvent('message',{data:updates.at(-1)}));
assert.equal(zoom.value,'107');
owner='two';manager.open();
zoom.value='93';zoom.dispatchEvent(new themeWindow.Event('input'));
assert.equal(written.length,0);
assert.equal(doc.querySelector('output').textContent,'93%');
zoom.dispatchEvent(new themeWindow.Event('change'));
assert.deepEqual(written,[['two','appearance.editorZoom',93,5]]);
assert.equal(loads,1,'config updates preserve controls and focus');
await themeWindow.happyDOM.close();
console.log('Appearance order passed during composition, delayed acknowledgment and subsequent updates.');
