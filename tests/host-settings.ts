import { ExternalEditors } from '../src/extension/remote-external';
import { openMarkdown } from '../src/extension/external';
import * as vscode from 'vscode';
import assert from 'node:assert/strict';

// Exercise the actual custom editor and its save queue with a non-file URI.
// Each authority owns a separate document even though their paths coincide.
async function testVirtualEditors(api: any, root: vscode.Uri, wait: (f:()=>boolean|Promise<boolean>, label:string)=>Promise<void>) {
  const scheme = 'paraflow-test';
  const files = new Map<string, Uint8Array>();
  const changes = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
  const read = (uri: vscode.Uri) => {
    const bytes = files.get(uri.toString());
    if (!bytes) throw vscode.FileSystemError.FileNotFound(uri);
    return bytes;
  };
  const unsupported = () => { throw vscode.FileSystemError.NoPermissions(); };
  let duringWrite: (() => Promise<void>) | undefined;
  const provider = vscode.workspace.registerFileSystemProvider(scheme, {
    onDidChangeFile: changes.event,
    watch: () => new vscode.Disposable(() => {}),
    stat: uri => ({ type: vscode.FileType.File, ctime: 1, mtime: 1, size: read(uri).length }),
    readFile: read,
    writeFile: async (uri, bytes) => {
      const edit = duringWrite;
      duringWrite = undefined;
      await edit?.();
      files.set(uri.toString(), bytes);
    },
    readDirectory: () => [], createDirectory: unsupported, delete: unsupported, rename: unsupported,
  });
  try {
    // Match the local profile URI supplied by the desktop UI host over Remote SSH.
    const storage = vscode.Uri.joinPath(root, 'mirror-test').with({ scheme: 'vscode-userdata' });
    const sessions = new ExternalEditors(storage);
    const local = new Set<string>();
    try {
      const out = vscode.Uri.joinPath(root, '导出 #1.md');
      for (const authority of ['first', 'second']) {
        const uri = vscode.Uri.parse(scheme + '://' + authority + '/same.md');
        const key = uri.toString(), source = 'Virtual ' + authority + '\r\n';
        files.set(key, Buffer.from(source));
        const document = await vscode.workspace.openTextDocument(uri);
        await vscode.commands.executeCommand('vscode.openWith', uri, 'paraflow.editor', { preview: false });
        await wait(() => api.modeStatus().uri === key && api.editorStatus().some((s: any) => s.uri === key && s.mounted),
          'virtual editor mounted ' + authority);
        await assert.rejects(api.testExternal(false), /Export|导出/);
        assert.deepEqual(await api.testExternal(true), [], 'cancel leaves the original alone');
        await assert.rejects(api.testExternal(true, uri), /local Markdown|本机 Markdown/);
        await api.testEdit(key, '草稿', 0, 100);
        if (authority === 'first') {
          assert.deepEqual(await api.testExternal(true, out), [out.toString()]);
        } else {
          await assert.rejects(api.testExternal(true, out), /already exists|已经存在/);
        }
        assert.equal(document.getText(), source + '草稿');
        assert.equal(document.isDirty, true);
        assert.equal(Buffer.from(read(uri)).toString(), source, 'export never saves the virtual file');
        assert.equal(Buffer.from(await vscode.workspace.fs.readFile(out)).toString(), 'Virtual first\r\n草稿');
        assert.equal(await document.save(), true);
        assert.equal(Buffer.from(read(uri)).toString(), source + '草稿');
        let mirror: vscode.Uri;
        await sessions.open(document, async target => {
          mirror = target;
          assert.equal(target.scheme, 'file');
          assert.ok(target.fsPath.startsWith(storage.fsPath));
          assert.ok(!local.has(target.fsPath));
          local.add(target.fsPath);
          assert.equal(Buffer.from(await vscode.workspace.fs.readFile(target)).toString(), source + '草稿');
          if (authority === 'first') {
            // Type just as the SSH provider writes the external edit, before the save resolves.
            duringWrite = async () => {
              const edit = new vscode.WorkspaceEdit();
              edit.insert(uri, document.positionAt(document.getText().length), '继续');
              assert.ok(await vscode.workspace.applyEdit(edit));
            };
          }
          await vscode.workspace.fs.writeFile(target, Buffer.from(source + '外部'));
          return true;
        });
        await wait(() => Buffer.from(read(uri)).toString() === source + '外部', 'saved external edit via virtual provider');
        if (authority === 'first') {
          assert.equal(document.getText(), source + '外部继续');
          assert.ok(await document.save());
          await wait(async () => Buffer.from(await vscode.workspace.fs.readFile(mirror)).toString() === source + '外部继续',
            'successive host edit refreshes the mirror without a false conflict');
        }
        assert.deepEqual(api.editorStatus().find((s:any) => s.uri === key).errors, []);
        await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
      }
    } finally { sessions.dispose(); }
  } finally { provider.dispose(); changes.dispose(); }
  console.log('VIRTUAL HOST PASS: custom editor, two authorities, profile storage, draft flush, exclusive copy and overlapping saves');
}

export async function testSettingsAndExternal(api: any, root: vscode.Uri, wait: (f:()=>boolean|Promise<boolean>, label:string)=>Promise<void>) {
  const uri = vscode.Uri.joinPath(root,'settings.md'), key = uri.toString();
  const source = [
    'Test text', '# Heading', '## Subheading', '- item', '> [!note] Note\n> Text',
    '> [!tip] List\n> - First\n>   - Nested', '> [!note]- Folded\n> Hidden',
    '> [!note] Table\n> > [!tip] Inner\n> > | A | B |\n> > |---|---|\n> > | 1 | 2 |',
    '> [!note] Math\n> $$\n> x = 1\n> $$', '> [!note] Code\n> ~~~js\n> let x = 1\n> ~~~',
  ].join('\n\n') + '\n';
  await vscode.workspace.fs.writeFile(uri, Buffer.from(source));
  const doc = await vscode.workspace.openTextDocument(uri);
  await vscode.commands.executeCommand('vscode.openWith',uri,'paraflow.editor');
  await wait(()=>api.editorStatus().some((s:any)=>s.uri===key && s.mounted),'settings mounted');
  const config = vscode.workspace.getConfiguration('paraflow',uri);
  const set = (name:string, value?:unknown)=>config.update(name,value,vscode.ConfigurationTarget.Workspace);
  const read = async()=>JSON.parse(await api.testDocument(key,{settings:true}));
  const original = await read();
  await api.testDocument(key,{position:1,selectionEnd:4});
  const workbench = vscode.workspace.getConfiguration('workbench');
  async function checkSelection(mode: string, scheme: string) {
    const state = JSON.parse(await api.testDocument(key, { selectionPaint: true, position: 1, selectionEnd: 4 }));
    const dark = scheme === 'dark';
    const projected = dark ? 'rgba(58, 112, 238, 0.32)' : 'rgba(0, 127, 255, 0.32)';
    const native = dark ? 'rgb(38, 79, 120)' : 'rgb(173, 214, 255)';
    assert.equal(state.mode, mode, JSON.stringify(state));
    if (mode === 'projected') assert.equal(state.blend, dark ? 'lighten' : 'darken');
    assert.equal(state.color, mode === 'projected' ? projected : native, JSON.stringify(state));
  }
  function checkCallout(state: any, style: string) {
    const { top, gap, ends } = state.callout, size = parseFloat(state.font);
    assert.equal(state.callout.style, style);
    assert.ok(Math.abs(top - size * .75) < .1 && gap > 0 && gap < top, JSON.stringify(state.callout));
    const depths = [1, 1, 1, 2, 1, 1];
    assert.equal(ends.length, depths.length, JSON.stringify(state.callout));
    ends.forEach(([bottom, right]: number[], i: number) => {
      // Code rows use transparent borders, rounded to physical pixels.
      assert.ok(Math.abs(bottom - top * depths[i]) <= 1 && Math.abs(right - size * 1.25 * depths[i]) <= 1,
        'Callout end ' + i + ' at ' + size + 'px: ' + JSON.stringify(state.callout));
    });
  }
  const prior = workbench.inspect('colorTheme')?.workspaceValue;
  try {
    await set('theme', 'github');
    for (const [host, choice, expected] of [
      ['Default Dark Modern', 'auto', 'dark'], ['Default Light Modern', 'auto', 'light'],
      ['Default Light Modern', 'dark', 'dark'], ['Default Dark Modern', 'light', 'light'],
    ]) {
      await workbench.update('colorTheme', host, vscode.ConfigurationTarget.Workspace);
      const style = choice === 'auto' ? 'default' : 'obsidian';
      await set('editing.calloutStyle', style);
      await set('appearance.colorScheme', choice);
      await wait(async () => {
        const s = await read();
        return s.theme === 'github' && s.scheme === expected && s.callout?.style === style;
      }, host + ' ' + choice);
      const state = await read();
      assert.deepEqual(state.selection, { anchor: 1, head: 4 });
      await checkSelection('projected', expected);
      console.log('GITHUB PALETTE', host, choice, state.scheme, state.palette.join(' '));
      checkCallout(state, style);
      assert.deepEqual(state.palette, expected === 'dark'
        ? ['#dadada', '#1c1c1c', '#58a6ff', '#333333', '#282828', '#b3b3b3', '#ff7b72']
        : ['#333333', '#ffffff', '#4183c4', '#dfe2e5', '#f8f8f8', '#777777', '#a626a4']);
    }
    for (const [command, mode] of [['source', 'source'], ['reading', 'reading']]) {
      await vscode.commands.executeCommand('paraflow.' + command);
      for (const color of ['light', 'dark']) {
        await set('appearance.colorScheme', color);
        await wait(async () => (await read()).scheme === color, mode + ' applies ' + color);
        await checkSelection(mode, color);
      }
    }
    await vscode.commands.executeCommand('paraflow.live');
    await set('appearance.colorScheme', 'light');
    await wait(async () => (await read()).scheme === 'light', 'light before preview');
    // Configuration changes may leave focus on the workbench while the same
    // custom editor remains mounted. Re-activate the tested editor before
    // exercising a command whose user-facing menu is scoped to that editor.
    await api.testEdit(key);
    await wait(() => api.modeStatus().uri === key, 'settings editor active before theme manager');
    await vscode.commands.executeCommand('paraflow.chooseColorScheme');
    const themeTab = () => vscode.window.tabGroups.all.flatMap(group => group.tabs).find(tab =>
      tab.input instanceof vscode.TabInputWebview && tab.input.viewType.endsWith('paraflow.themeManager'));
    await wait(() => !!themeTab(), 'theme manager opens without changing configuration');
    assert.equal(vscode.workspace.getConfiguration('paraflow', uri).get('appearance.colorScheme'), 'light');
    await vscode.window.tabGroups.close(themeTab()!, true);
    await wait(async () => (await read()).scheme === 'light', 'cancel restores the previous scheme');
    await set('appearance.colorScheme', 'auto');
    for (const id of ['newsprint', 'pixyll', 'whitey', 'github']) {
      await set('theme', id);
      for (const [host, expected] of [['Default Light Modern', 'light'], ['Default Dark Modern', 'dark']]) {
        await workbench.update('colorTheme', host, vscode.ConfigurationTarget.Workspace);
        await wait(async () => {
          const current = await read();
          return current.theme === id && current.scheme === expected;
        }, id + ' follows ' + host);
        await checkSelection('projected', expected);
      }
      if (id === 'github' || id === 'pixyll') {
        // Exercise em-based headings and Pixyll's fixed pixel overrides.
        const base = (await read()).headings;
        const zoom = id === 'github' ? 120 : 80;
        await set('appearance.editorZoom', zoom);
        await wait(async () => (await read()).zoom === zoom / 100, id + ' zoom');
        const scaled = await read();
        checkCallout(scaled, 'obsidian');
        const sizes = scaled.headings;
        for (const i of [0, 1]) {
          assert.ok(base[i] > 0 && Math.abs(sizes[i] - base[i] * zoom / 100) < 0.05,
            `${id} h${i+1} must scale once, got ${base[i]} → ${sizes[i]} at ${zoom}%`);
        }
        await set('appearance.editorZoom');
        await wait(async () => (await read()).zoom === 1, id + ' zoom reset');
      }
    }
    console.log('THEME FOLLOW PASS: GitHub, Newsprint, Pixyll and Whitey, including mixed host and content selection colors.');
    await set('appearance.colorScheme', 'light');
    await set('theme', 'night');
    await wait(async () => {
      const current = await read();
      return current.theme === 'night' && current.scheme === 'dark';
    }, 'Night keeps its dark palette');
    await checkSelection('projected', 'dark');
  } finally {
    await workbench.update('colorTheme', prior, vscode.ConfigurationTarget.Workspace);
    await set('appearance.colorScheme');
    await set('editing.calloutStyle');
    await set('theme');
  }
  await set('appearance.fontSize',21);
  await set('tables.wordWrap',false);
  await set('lists.markerStyle','square');
  await wait(async()=>{const s=await read();return s.font==='21px' && s.marker==='square' && s.wrap==='false';},'resource settings reach webview');
  await set('appearance.editorZoom',107);
  await wait(async()=>(await read()).zoom === 1.07,'non-preset editor zoom reaches the active editor');
  assert.deepEqual((await read()).selection,{anchor:1,head:4});
  await vscode.commands.executeCommand('paraflow.source');
  await set('source.lineNumbers',false);
  await set('source.activeLine',false);
  await wait(async()=>{const s=await read();return !s.numbers && !s.active && s.zoom===1.07;},'source display live update');
  for(const name of ['source.lineNumbers','source.activeLine','tables.wordWrap','lists.markerStyle','appearance.fontSize','appearance.editorZoom']) await set(name);
  await wait(async()=>{const s=await read();return s.numbers && s.active && s.font===original.font && s.zoom===original.zoom && s.wrap==='true';},'reset settings');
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
  await assert.rejects(openMarkdown(doc,false,async()=>{throw Error('conflict');},async()=>{throw Error('unexpected open');}),/conflict/);
  await testVirtualEditors(api, root, wait);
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
