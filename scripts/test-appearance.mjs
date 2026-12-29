import { createRequire } from 'node:module';
import { strToU8, zipSync } from 'fflate';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { build } from 'esbuild';
const w = new Window({url:'https://paraflow.test/',settings:{enableJavaScriptEvaluation:true,disableCSSFileLoading:true}});
w.document.body.innerHTML='<div id="editor"></div>';w.document.body.dataset.resourceBase='https://paraflow.test/';
const core=w.eval(await fs.readFile('dist/editor-core.js','utf8')+'\nParaFlowEditor;');
const inspector=await build({stdin:{contents:"export { EditorView } from '@codemirror/view';",resolveDir:process.cwd()},bundle:true,format:'iife',globalName:'Inspector',write:false});
const {EditorView}=w.eval(inspector.outputFiles[0].text+'\nInspector;');
const errors=[];
function mount(source){
 let text=source,revision=0;const listeners=new Set();
 const session={snapshot:()=>({text,editorText:text,revision,lineSeparator:'\n',editingEnabled:true}),subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},assertCanApply(){},requestAutomaticSave:async()=> 'disabled',apply(changes){for(const c of [...changes].reverse())text=text.slice(0,c.from)+c.insert+text.slice(c.to);revision++;for(const fn of listeners)fn(session.snapshot());}};
 const binding=core.mount('live',w.document.querySelector('#editor'),session,e=>errors.push(String(e)),()=>{});
 return {binding,session,view:EditorView.findFromDOM(w.document.querySelector('.cm-editor'))};
}
{
 const source='Before\n\n![本地图片](image.png)\n\nAfter';
 const {binding,view,session}=mount(source);
 const img=()=>view.dom.querySelector('.paraflow-image-preview img');
 const first=img();
 Object.defineProperties(first,{naturalWidth:{value:640},naturalHeight:{value:320}});
 first.dispatchEvent(new w.Event('load'));
 view.dispatch({selection:{anchor:source.indexOf('图片')}});
 const styles=()=>[...view.contentDOM.querySelectorAll('.cm-line')].find(line=>line.textContent.includes('image.png'))?.querySelectorAll('span').length;
 const active=styles();
 assert.ok(active>0,'image source is highlighted');
 assert.equal(img().getAttribute('width'),'640','a remounted image reserves its natural size before loading');
 assert.equal(img().getAttribute('height'),'320');
 view.contentDOM.dispatchEvent(new w.MouseEvent('mousedown',{button:0,bubbles:true}));
 view.dispatch({selection:{anchor:1}});
 assert.ok(view.dom.querySelector('.paraflow-image-companion'));
 assert.equal(styles(),active,'holding outside the image retains the source and its styles');
 w.document.dispatchEvent(new w.MouseEvent('mouseup',{button:0,bubbles:true}));
 await Promise.resolve();
 assert.equal(styles(),undefined,'release hides the source');
 assert.equal(session.snapshot().text,source);
 binding.destroy();
}
// A single Markdown separator next to a standalone image is presentation spacing.
// It must not accept a caret; extra blank source paragraphs remain editable.
for(const source of ['![alt](image.png)\n\nAfter','Before\n\n![alt](image.png)','```js\nx\n```\n\n![alt](image.png)', '- Bullet\n\n1. Ordered', '| A |\n| - |\n| B |\n\n<table><tr><td>C</td></tr></table>']){
 const {binding,view,session}=mount(source);await new Promise(r=>setTimeout(r,80));
 const gap=source.lastIndexOf('\n\n')+1;
 view.dispatch({selection:{anchor:gap}});
 assert.notEqual(view.state.selection.main.head,gap,'image separator is not an insertion point: '+JSON.stringify(source));
 assert.equal(session.snapshot().text,source);binding.destroy();
}
{
 const source='![alt](image.png)\n\n\nAfter';const {binding,view}=mount(source);await new Promise(r=>setTimeout(r,80));const gap=source.indexOf('\n\n')+1;
 view.dispatch({selection:{anchor:gap}});assert.equal(view.state.selection.main.head,gap,'an extra real blank paragraph remains editable');binding.destroy();
}
{
 const source='Before inline ![alt](image.png) text\n\nAfter';const {binding,view,session}=mount(source);await new Promise(r=>setTimeout(r,80));view.dispatch({selection:{anchor:3,head:8}});
 const before=binding.viewState().selection;
 for(const id of ['github','newsprint','night','pixyll','whitey','vscode','untrusted']){
  core.configureAppearance(id);assert.deepEqual(binding.viewState().selection,before,'appearance preserves selection');assert.equal(session.snapshot().text,source);assert.equal(w.document.documentElement.dataset.paraflowTheme, ['vscode','untrusted'].includes(id)?undefined:id);
 }
 const root = w.document.documentElement;
 for (const id of ['github', 'newsprint', 'pixyll', 'whitey']) {
  for (const [choice, hostDark, expected] of [['auto', true, 'dark'], ['auto', false, 'light'], ['light', true, 'light'], ['dark', false, 'dark']]) {
   core.configureAppearance(id, { 'appearance.colorScheme': choice, 'host.dark': hostDark });
   assert.equal(root.dataset.paraflowColorScheme, expected, id + ' ' + choice);
   assert.deepEqual(binding.viewState().selection, before);
   if (id === 'github') {
    const props = ['foreground', 'background', 'accent'].map(name => root.style.getPropertyValue('--paraflow-' + name));
    assert.deepEqual(props, expected === 'dark' ? ['#dadada', '#1c1c1c', '#58a6ff'] : ['#333333', '#ffffff', '#4183c4']);
   }
  }
 }
 core.configureAppearance('night', { 'appearance.colorScheme': 'light' });
 assert.equal(root.dataset.paraflowColorScheme, 'dark');
 core.configureAppearance('vscode', { 'appearance.colorScheme': 'dark' });
 assert.equal(root.dataset.paraflowColorScheme, undefined);
 assert.equal(root.style.getPropertyValue('--paraflow-background'), '');
 binding.destroy();const reading=core.mountReading(w.document.querySelector('#editor'),session,e=>errors.push(String(e)),()=>{},()=>{});
 for(const id of ['night','github']){core.configureAppearance(id);assert.equal(session.snapshot().text,source);assert.ok(w.document.querySelector('.paraflow-reading article').textContent.includes('Before inline'));}reading.destroy();
}
{
 const {binding,session,view}=mount('A paragraph\n\n- item');
 const source=session.snapshot().text;
 const manifest=JSON.parse(await fs.readFile('package.json','utf8'));
 const props=Object.assign({},...manifest.contributes.configuration.map(group=>group.properties));
 const nls=await Promise.all(['package.nls.json','package.nls.zh-cn.json'].map(async file=>JSON.parse(await fs.readFile(file,'utf8'))));
 const config={};
 for (const [key,rule] of Object.entries(props)) {
   assert.ok(nls.every(labels=>labels[key+'.description']),key);
   const value=rule.enum?.find(v=>v!==rule.default) ?? rule.minimum ?? (rule.type==='boolean' ? !rule.default : key.endsWith('Color')?'#ea4400':'Arial');
   config[key.slice(9)]=value;
 }
 core.configureAppearance('github',config);
 assert.equal(w.document.body.dataset.indent,'true');
 assert.equal(w.document.body.dataset.disableTextDrag,'false');
 assert.equal(w.document.documentElement.style.getPropertyValue('--paraflow-accent'),'#ea4400');
 const zoom=props['paraflow.appearance.editorZoom'];
 assert.deepEqual([zoom.minimum,zoom.default,zoom.maximum],[80,100,120]);
 assert.equal(zoom.enum,undefined);
 for(const [zoom, scale] of [[80,'0.8'], [95,'0.95'], [100,'1'], [107,'1.07'], [79,'1'], [121,'1'], [95.4,'1']]) {
  core.configureAppearance('github',{ 'appearance.editorZoom':zoom });
  assert.equal(w.document.documentElement.style.getPropertyValue('--paraflow-editor-zoom'),scale);
 }
 core.configureAppearance('github',{ 'appearance.editorZoom':120, 'editing.bodyTabMode':'tab-stops', 'editing.bodyTabSize':4, 'source.tabSize':1 });
 assert.equal(w.document.documentElement.style.getPropertyValue('--paraflow-editor-zoom'),'1.2');
 assert.equal(w.document.documentElement.style.getPropertyValue('--paraflow-body-tab-display'),'inline');
 assert.equal(w.document.documentElement.style.getPropertyValue('--paraflow-body-tab-size'),'4');
 binding.setMode('source');
 assert.equal(view.state.tabSize,1);
 core.configureAppearance('vscode',{});
 assert.equal(view.state.tabSize,4);
 assert.equal(w.document.documentElement.style.getPropertyValue('--paraflow-accent'),'');
 assert.equal(session.snapshot().text,source);
 binding.destroy();
}
// Import the same in-memory ZIP that the extension consumes. Invalid entries must
// fail before the catalog or the active theme can change.
const pkg = await build({ entryPoints:['src/extension/theme-package.ts'], bundle:true,
  platform:'node', format:'cjs', write:false });
const mod = {exports:{}};
new Function('module','require',pkg.outputFiles[0].text)(mod,createRequire(import.meta.url));
const archive = files => zipSync(Object.fromEntries(Object.entries(files).map(([p,v])=>[p,strToU8(v)])));
const parse = files => mod.exports.unpackTheme(archive(files),'Mint');
const mint = parse({
  'Mint/theme.json': JSON.stringify({schemaVersion:1,id:'mint',name:'Mint',colorScheme:'adaptive'}),
  'Mint/theme.css': ':root{--bg-color:#ecfffa;color:#202020} body.theme-dark{color:#eeeeee} #write h1{color:#006644} @font-face{font-family:Mint;src:url("./assets/a%20b.woff2")}',
  'Mint/assets/a b.woff2':'sample',
  'Mint/overrides.css': 'h2{color:green}',
});
assert.match(mint.css,/--paraflow-background:#ecfffa/);
assert.match(mint.css,/--paraflow-foreground:#202020/);
assert.match(mint.css,/data-paraflow-color-scheme="dark"/);
assert.match(mint.css,/\.paraflow-heading-1/);
assert.match(mint.css,/data:font\/woff2;base64,c2FtcGxl/);
assert.match(mint.css,/\.paraflow-heading-2/);
assert.equal(parse({'mint.css':'#write{color:red}'}).name,'Mint');
const collection = {
  'Bundle/theme.json': JSON.stringify({schemaVersion:1,type:'package',id:'pair',name:'Pair',themes:['day','night']}),
  'Bundle/assets/open.woff2':'sample',
  'Bundle/day/theme.json':JSON.stringify({id:'day',name:'Day',colorScheme:'light'}),
  'Bundle/day/theme.css':'@font-face{font-family:Open;src:url("../assets/open.woff2")} body[data-paraflow-theme="day"] .markdown-reading-view, body[data-paraflow-theme="day"] .markdown-source-view.mod-cm6.is-live-preview:not(:is(.cm-table-widget *)){--paraflow-content-color:#171717;--paraflow-content-font:Open}',
  'Bundle/night/theme.json':JSON.stringify({id:'night',name:'Night',colorScheme:'dark'}),
  'Bundle/night/theme.css':'body{background-color:#171717}',
  'Bundle/source/day/theme.json':'unused source',
};
const day = parse(collection);
assert.deepEqual(day.themes.map(info=>info.name),['Day','Night']);
assert.match(day.css,/data:font\/woff2;base64,c2FtcGxl/);
assert.match(day.css,/:root\{[^}]*--paraflow-foreground:#171717/);
assert.match(day.css,/--paraflow-font-family:Open/);
const night = mod.exports.unpackTheme(archive(collection),'Mint',1);
assert.equal(night.scheme,'dark');
assert.match(night.css,/--paraflow-background:#171717/);
for(const path of ['../day/hidden.png','../../outside.png','../assets/../day/hidden.png','../assets/missing.png']){
  assert.throws(()=>parse({...collection,'Bundle/day/hidden.png':'unused','Bundle/night/theme.css':'p{background:url('+path+')}'}),/resource|path/i);
}
assert.throws(()=>parse({...collection,'Bundle/night/theme.json':collection['Bundle/day/theme.json']}),/theme id/);
for (const path of ['../a','./a','a/../b','/absolute','a\\b','C:/outside','aux.txt','THEME.css']) {
  assert.throws(()=>parse({'theme.css':'a{color:red}',[path]:'x'}),/path/i,path);
}
for (const rule of ['h2{color:red','h2{color:var(--accent}', '@import "remote.css";','body{--img:url(https://example.org/a.png)}',
  'p{background:url(%2e%2e/x.png)}','p{background:url(x.png)}','p{background:image-set("https://example.org/x.png" 2x)}',
  'p{background:\\75rl(https://example.org/x.png)}','@font-face{src:url(file:///a.woff2)}']) {
  assert.throws(()=>parse({'theme.css':rule}),undefined,rule);
}
assert.throws(()=>parse({'theme.json':'{"name":"Empty"}','unrelated.css':'*{color:blue}'}),/theme.css/);
assert.throws(()=>parse({'theme.css':'a{color:red}','overrides.css':'a{background:url(missing.png)}'}),/resource/);
core.configureAppearance('custom', {'appearance.themeCSS':mint.css,'appearance.themeScheme':mint.scheme,'host.dark':true});
assert.equal(w.document.documentElement.dataset.paraflowColorScheme,'dark');
assert.equal(w.document.getElementById('paraflow-imported-theme').textContent,mint.css);
core.configureAppearance('github');
assert.equal(w.document.getElementById('paraflow-imported-theme'),null);

const fontCSS=await fs.readFile('dist/themes/fonts.css','utf8');
for(const match of fontCSS.matchAll(/url\(["']?([^\)"']+)/g)){
 if(match[1].startsWith('data:'))continue;
 assert.match(match[1], /^[^/]+\/assets\//);
 await fs.access('dist/themes/'+match[1]);
}
for(const id of ['github','newsprint','night','pixyll','whitey']){
 const theme=JSON.parse(await fs.readFile('dist/themes/'+id+'/theme.json','utf8'));
 assert.equal(theme.id,'typora-'+id);
}
await fs.access('dist/themes/NOTICE.txt');
assert.ok(fontCSS.includes('ParaFlow Open Sans'));
assert.deepEqual(errors,[]);await w.happyDOM.close();console.log('Appearance and image-boundary regression passed');
