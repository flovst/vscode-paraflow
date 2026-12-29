import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Window } from 'happy-dom';

const w = new Window({ settings: { enableJavaScriptEvaluation: true } });
w.document.body.innerHTML = '<main id="editor"></main><div id="conflict"><button id="reload"></button><button id="recover"></button><button id="compare"></button></div>';
const sent = [], applied = [], styles = [];
let session;
w.acquireVsCodeApi = () => ({ getState() {}, setState() {}, postMessage(message) { sent.push(message); } });
w.ParaFlowEditor = {
  transfers: { connect() {}, async settled() {} },
  configureAppearance(theme, settings) { styles.push(settings?.['appearance.themeCSS']); applied.push([theme, settings?.['appearance.fontSize']]); },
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
const importedSettings = { 'appearance.customTheme': 'mint', 'appearance.fontSize': 15 };
send({type:'appearance',theme:'custom',settings:{...importedSettings, 'appearance.themeCSS':'mint css'}});
send({type:'appearance',theme:'custom',settings:{...importedSettings,'appearance.fontSize':16}});
assert.deepEqual(styles.slice(-2),['mint css','mint css']);
send({type:'appearance',theme:'custom',settings:{...importedSettings,'appearance.customTheme':'other','appearance.themeCSS':'other css'}});
assert.equal(styles.at(-1),'other css');
await w.happyDOM.close();

// Reuse the real theme Webview markup. Reopening from another root must
// retarget the same panel, and a slider drag commits only on change.
const written = [], updates = [];
let owner = {uri:'one'}, receive, loads=0, html;
const panel = {reveal(){},onDidDispose(){},webview:{
  set html(value){html=value;loads++}, onDidReceiveMessage(f){receive=f},
  postMessage(message){updates.push(message);return true},
}};
const host = {
  env:{language:'zh-cn'}, ViewColumn:{Active:1}, ConfigurationTarget:{WorkspaceFolder:5},
  window:{createWebviewPanel:()=>panel,activeColorTheme:{kind:2}},ColorThemeKind:{Dark:2,HighContrast:3},
  workspace:{workspaceFile:{},getConfiguration:(_,doc)=>({
    get:(key,fallback)=>key==='appearance.editorZoom'?107:fallback,inspect:key=>key==='appearance.customTheme'?{}:{workspaceFolderValue:100},
    update:async(key,value,scope)=>{written.push([doc.uri,key,value,scope])},
  })},
};
const themeBundle = await build({entryPoints:['src/extension/theme-manager.ts'],bundle:true,format:'cjs',external:['vscode'],write:false});
const module={exports:{}};
new Function('module','require',themeBundle.outputFiles[0].text)(module,()=>host);
const custom={id:'12345678901234567890',name:'Mint <test>',scheme:'adaptive'};
const library={list:[],find:id=>library.list.find(t=>t.id===id),pick:async()=>{library.list.push(custom);return custom},
  css:async()=>':root{--paraflow-background:#c7efe2}',export:async item=>{library.exported=item}};
const snippetActions=[];
const snippets={list:uri=>uri==='two'?[{name:'test.css',enabled:true}]:undefined, action:async(...args)=>snippetActions.push(args)};
const manager=new module.exports.ThemeManager(()=>owner,library,snippets);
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
assert.equal(doc.querySelector('#folder').disabled,true);
assert.equal(doc.querySelector('#refresh').disabled,true);
owner={uri:'two'};manager.open();
await receive({type:'set',key:'theme',value:'night',owner:'one'});
themeWindow.dispatchEvent(new themeWindow.MessageEvent('message',{data:updates.at(-1)}));
zoom.value='93';zoom.dispatchEvent(new themeWindow.Event('input'));
assert.equal(written.length,0);
assert.equal(doc.querySelector('output').textContent,'93%');
zoom.dispatchEvent(new themeWindow.Event('change'));
assert.deepEqual(written,[['two','appearance.editorZoom',93,5]]);
assert.equal(loads,1,'config updates preserve controls and focus');
await receive({type:'import',request:0,owner:'two'});
for(const data of updates.slice(-2)) themeWindow.dispatchEvent(new themeWindow.MessageEvent('message',{data}));
assert.equal(doc.querySelector('#installed option').textContent,custom.name);
assert.match(doc.querySelector('#sample').shadowRoot.querySelector('#theme').textContent,/\.page\{--paraflow-background:#c7efe2\}/);
assert.equal(written.length,1,'import only previews');
await receive({type:'apply',id:custom.id,owner:'one'});
assert.equal(written.length,1,'discard a theme apply from the previous root');
await receive({type:'apply',id:custom.id,owner:'two'});
assert.deepEqual(written.slice(-2),[['two','appearance.customTheme',custom.id,5],['two','theme','custom',5]]);
await receive({type:'export',id:custom.id,owner:'two'});
assert.equal(library.exported,custom);
const input=doc.querySelector('#files input');
assert.equal(input.checked,true);
await receive({type:'snippet',owner:'one',action:'toggle',name:'test.css',enabled:false});
assert.equal(snippetActions.length,0,'ignore delayed clicks from another workspace root');
input.click();doc.querySelector('#refresh').click();doc.querySelector('#folder').click();
assert.deepEqual(snippetActions.map(a=>a.slice(0,2)),[['two','toggle'],['two','refresh'],['two','folder']]);
assert.deepEqual(snippetActions[0].slice(2),['test.css',false]);
const imported={...custom,id:custom.id+':1'};
themeWindow.dispatchEvent(new themeWindow.MessageEvent('message',{data:{
  ...updates.find(u=>u.type==='state'),theme:'custom',owner:'one',custom:imported.id,library:[custom,imported]
}}));
assert.equal(doc.querySelector('#installed').value,imported.id,'use the new root’s active theme');
assert.equal(new Set(Array.from(doc.querySelectorAll('#installed option'),o=>o.textContent)).size,2);
await themeWindow.happyDOM.close();

// Recreate the extension with the same workspace memento to check trust and persistence.
const snippetBundle=await build({entryPoints:['src/extension/snippets.ts'],platform:'node',bundle:true,format:'cjs',external:['vscode'],write:false});
const storage=new Map(), context={subscriptions:[],workspaceState:{get:(k,d)=>storage.get(k)??d,update:(k,v)=>storage.set(k,v)}};
const folder={uri:{scheme:'file',path:'/notes',toString:()=>'/notes'}};
let calls=0, exists=false;
const register=()=>({dispose(){}});
const workspace={isTrusted:false,createFileSystemWatcher:()=>({onDidChange:register,onDidCreate:register,onDidDelete:register}),
  onDidSaveTextDocument:register,onDidGrantWorkspaceTrust:register,onDidChangeWorkspaceFolders:register,getWorkspaceFolder:()=>folder,
  fs:{stat:async()=>{if(!exists)throw {code:'FileNotFound'};return {type:2}},readDirectory:async()=>{calls++;return [['demo.css',1]]},readFile:async()=>Buffer.from('h1{color:red}')}};
const api={workspace,Uri:{joinPath:(base,path)=>({...base,path:base.path+'/'+path})},FileType:{File:1,SymbolicLink:64}};
const snip={exports:{}};
new Function('module','require',snippetBundle.outputFiles[0].text)(snip,name=>name==='vscode'?api:createRequire(import.meta.url)(name));
const reload=()=>new snip.exports.Snippets(context,()=>{});
const first=reload();
assert.equal(first.list(folder.uri),undefined);
await first.action(folder.uri,'refresh');
assert.equal(calls,0,'no directory reads before trust');
workspace.isTrusted=true;
first.list(folder.uri);await first.action(folder.uri,'refresh');
assert.equal(calls,0,'do not read a missing snippets directory on first launch');
exists=true;
await first.action(folder.uri,'refresh');await first.action(folder.uri,'toggle','demo.css',true);
const second=reload();second.list(folder.uri);await second.action(folder.uri,'refresh');
assert.match(second.list(folder.uri)[0].css,/color:red/);
workspace.isTrusted=false;
assert.equal(second.list(folder.uri),undefined,'cached snippets remain inaccessible without trust');
console.log('Appearance order passed during composition, delayed acknowledgment and subsequent updates.');
