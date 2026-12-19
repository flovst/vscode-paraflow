import { openMarkdown } from '../src/extension/external';
import * as vscode from 'vscode';
import assert from 'node:assert/strict';

export async function testSettingsAndExternal(api: any, root: vscode.Uri, wait: (f:()=>boolean|Promise<boolean>, label:string)=>Promise<void>) {
  const uri = vscode.Uri.joinPath(root,'settings.md'), key = uri.toString();
  const source = 'Test text\n\n- item\n';
  await vscode.workspace.fs.writeFile(uri, Buffer.from(source));
  const doc = await vscode.workspace.openTextDocument(uri);
  await vscode.commands.executeCommand('vscode.openWith',uri,'paraflow.editor');
  await wait(()=>api.editorStatus().some((s:any)=>s.uri===key && s.mounted),'settings mounted');
  const config = vscode.workspace.getConfiguration('paraflow',uri);
  const set = (name:string, value?:unknown)=>config.update(name,value,vscode.ConfigurationTarget.Workspace);
  const read = async()=>JSON.parse(await api.testDocument(key,{settings:true}));
  const original = await read();
  await api.testDocument(key,{position:1,selectionEnd:4});
  await set('appearance.fontSize',21);
  await set('tables.wordWrap',false);
  await set('lists.markerStyle','square');
  await wait(async()=>{const s=await read();return s.font==='21px' && s.marker==='square' && s.wrap==='false';},'resource settings reach webview');
  assert.deepEqual((await read()).selection,{anchor:1,head:4});
  await vscode.commands.executeCommand('paraflow.source');
  await set('source.lineNumbers',false);
  await set('source.activeLine',false);
  await wait(async()=>{const s=await read();return !s.numbers && !s.active;},'source display live update');
  for(const name of ['source.lineNumbers','source.activeLine','tables.wordWrap','lists.markerStyle','appearance.fontSize']) await set(name);
  await wait(async()=>{const s=await read();return s.numbers && s.active && s.font===original.font && s.wrap==='true';},'reset settings');
  assert.equal(doc.getText(),source); assert.equal(doc.isDirty,false);
  await api.testEdit(key,'delayed',0,180);
  assert.deepEqual(await api.testExternal(false),[key]);
  assert.equal(Buffer.from(await vscode.workspace.fs.readFile(uri)).toString(),source+'delayed');
  await vscode.commands.executeCommand('paraflow.live');
  await api.testEdit(key,'draft');
  const copy = vscode.Uri.joinPath(root,'local-copy.md');
  assert.deepEqual(await api.testExternal(true,copy),[copy.toString()]);
  assert.equal(Buffer.from(await vscode.workspace.fs.readFile(copy)).toString(),source+'delayeddraft');
  assert.equal(doc.isDirty,true);
  await assert.rejects(api.testExternal(true,copy),/already exists|已经存在/);
  assert.deepEqual(await api.testExternal(false),[key]);
  await vscode.commands.executeCommand('paraflow.reading');
  assert.deepEqual(await api.testExternal(false),[key]);
  assert.deepEqual(api.editorStatus().find((s:any)=>s.uri===key).errors,[]);
  await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
  const provider=vscode.workspace.registerTextDocumentContentProvider('paraflow-test', {
    provideTextDocumentContent: uri => 'Virtual '+uri.authority
  });
  try {
    const out=vscode.Uri.joinPath(root,'virtual.md');
    const opened:string[]=[];
    for (const authority of ['first','second']) {
      const virtual=await vscode.workspace.openTextDocument(vscode.Uri.parse('paraflow-test://'+authority+'/same.md'));
      const invoke=(copy:boolean)=>openMarkdown(virtual,copy,async()=>{},async uri=>{opened.push(uri.toString());return true;},async()=>out);
      await assert.rejects(invoke(false),/Export|导出/);
      if(authority==='first') await invoke(true);
      else await assert.rejects(invoke(true),/already exists|已经存在/);
    }
    assert.deepEqual(opened,[out.toString()]);
    assert.equal(Buffer.from(await vscode.workspace.fs.readFile(out)).toString(),'Virtual first');
    await assert.rejects(openMarkdown(doc,false,async()=>{throw Error('conflict');},async()=>{throw Error('unexpected open');}),/conflict/);
    console.log('VIRTUAL HOST PASS: two authorities, local copy only, no overwrite');
  } finally { provider.dispose(); }
  console.log('SETTINGS HOST PASS: live updates, reset, selection, 3 modes, deferred save, exclusive copy');
}

export async function stress(api:any, root:vscode.Uri) {
  const source=Array.from({length:100000},(_,i)=>'Paragraph '+i).join('\n');
  const memory=()=>Math.round(process.memoryUsage().rss/1048576);
  console.log('STRESS initial host RSS MiB',memory());
  for(let i=1;i<=3;i++){
    const uri=vscode.Uri.joinPath(root,'stress-'+i+'.md'), key=uri.toString();
    await vscode.workspace.fs.writeFile(uri,Buffer.from(source));
    const start=performance.now();
    await vscode.commands.executeCommand('vscode.openWith',uri,'paraflow.editor', {preview:false});
    const current=()=>api.editorStatus().find((s:any)=>s.uri===key);
    while (!current()?.mounted && !current()?.errors.length && performance.now()-start<90000)
      await new Promise(resolve=>setTimeout(resolve,100));
    assert.ok(current()?.mounted,JSON.stringify(current()));
    const data=JSON.parse(await api.testDocument(key,{settings:true}));
    assert.equal(data.length,source.length);
    assert.deepEqual(current().errors,[]);
    console.log('STRESS',JSON.stringify({tabs:i,panels:api.editorStatus().length,ms:Math.round(performance.now()-start),hostRSSMiB:memory(),webHeap:data.memory,length:data.length}));
  }
}
