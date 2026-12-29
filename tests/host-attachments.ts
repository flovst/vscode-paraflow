import * as vscode from 'vscode';
import assert from 'node:assert/strict';

export async function testAttachments(api: any, root: vscode.Uri, waitFor: (f: () => boolean | Promise<boolean>, name: string) => Promise<void>) {
  const file = vscode.Uri.joinPath(root, '实验 记录.md'), key = file.toString();
  const folder = vscode.Uri.joinPath(root, '实验 记录.assets');
  const files = async () => (await vscode.workspace.fs.readDirectory(folder)).map(([name]) => name).sort();
  const mounted = () => api.editorStatus().find((s: any) => s.uri === key && s.mounted);
  const edit = async (action: object) => JSON.parse(await api.testDocument(key, action));
  const mode = async (command: string, name: string) => {
    await vscode.commands.executeCommand(command);
    await waitFor(() => api.modeStatus().mode === name, name);
  };
  const open = async () => {
    await vscode.commands.executeCommand('vscode.openWith', file, 'paraflow.editor', { preview: false });
    await waitFor(() => api.modeStatus().uri === key && !!mounted(), 'attachment source');
  };
  const text = 'First\n\nLast\n\n';
  await vscode.workspace.fs.writeFile(file, Buffer.from(text));
  await open();
  const doc = await vscode.workspace.openTextDocument(file);
  const paste = await edit({ position: text.length, transfer: { names: ['image.png'], repeat: 2 } });
  const shots = await files();
  assert.equal(shots.length, 2);
  for (const name of shots) {
    assert.match(name, /^实验 记录-\d{17}(?: 1)?\.png$/);
    assert.ok(paste.text.includes('./实验%20记录.assets/' + name.replaceAll(' ', '%20')));
  }
  assert.equal(doc.getText(), paste.text);
  await edit({ position: 0 });
  const visible = async () => (await edit({ images: true })).images.filter((v: number[]) => v[0] > 0).length;
  await waitFor(async () => await visible() === 2, 'two local images displayed');
  await mode('paraflow.source', 'SourceMode');
  const dropped = await edit({ position: paste.text.length, transfer: { drop: true, names: ['图.png', '图.png', '资料 #1.txt'] } });
  assert.ok(dropped.text.startsWith('![图](./实验%20记录.assets/图.png)\n![图 1](./实验%20记录.assets/图%201.png)\n[资料 #1.txt](./实验%20记录.assets/资料%20%231.txt)'), dropped.text);
  assert.equal((await files()).length, 5);
  const read = async (name: string) => Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(folder, name)));
  assert.equal((await read('资料 #1.txt')).toString(), 'Text content');
  assert.deepEqual(await read('图.png'), await read('图 1.png'));
  await vscode.commands.executeCommand('paraflow.undo');
  await waitFor(() => doc.getText() === paste.text, 'one undo removes the batch');
  assert.equal((await files()).length, 5);
  await vscode.commands.executeCommand('paraflow.redo');
  await waitFor(() => doc.getText() === dropped.text, 'redo restores links');
  await mode('paraflow.reading', 'ReadingView');
  await edit({ transfer: { names: ['ignored.png'], drop: true } });
  assert.equal((await files()).length, 5);
  await waitFor(async () => await visible() >= 2, 'local images in reading mode');
  await mode('paraflow.live', 'LivePreview');
  await vscode.commands.executeCommand('workbench.action.files.save');
  await waitFor(() => !doc.isDirty, 'attachments saved');
  assert.equal(Buffer.from(await vscode.workspace.fs.readFile(file)).toString(), dropped.text);
  await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
  await waitFor(() => !mounted(), 'attachment editor closed');
  await open();
  assert.equal((await edit({})).text, dropped.text);
  assert.deepEqual(mounted().errors, []);
  await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
  const renamed = vscode.Uri.joinPath(root, '新名称.md');
  const move = new vscode.WorkspaceEdit();
  move.renameFile(file, renamed);
  assert.ok(await vscode.workspace.applyEdit(move));
  await waitFor(async () => Buffer.from(await vscode.workspace.fs.readFile(renamed)).toString().includes('./新名称.assets/图.png'), 'renamed links');
  assert.equal((await vscode.workspace.fs.readDirectory(vscode.Uri.joinPath(root, '新名称.assets'))).length, 5);
  const path = (leaf: string) => vscode.Uri.joinPath(root, leaf);
  const contents = async (uri: vscode.Uri) => Buffer.from(await vscode.workspace.fs.readFile(uri)).toString();
  const put = (leaf: string, text: string) => vscode.workspace.fs.writeFile(path(leaf), Buffer.from(text));
  const rename = async (from: string, to: string) => {
    const edit = new vscode.WorkspaceEdit();
    edit.renameFile(path(from), path(to));
    assert.ok(await vscode.workspace.applyEdit(edit));
  };
  const shared = '![图](./新名称.assets/图.png#part "title")';
  await put('outside.md', shared + '\n\n`' + shared + '`');
  await put('shared.txt', 'shared');
  await put('sub/taken.assets/图.png', 'preserve');
  await put('sub/inside.md', '[file](../shared.txt)');
  await rename('新名称.md', 'sub/taken.md');
  await waitFor(async () => (await contents(path('outside.md'))).includes('sub/taken.assets%201/图.png'), 'external reference after collision');
  assert.equal(await contents(path('sub/taken.assets/图.png')), 'preserve');
  assert.ok((await contents(path('sub/taken.md'))).includes('./taken.assets%201/图.png'));
  assert.equal((await vscode.workspace.fs.readDirectory(path('sub/taken.assets 1'))).length, 5);
  await vscode.workspace.fs.createDirectory(path('nested'));
  await rename('sub', 'nested/new');
  await waitFor(async () => (await contents(path('nested/new/inside.md'))).includes('../../shared.txt') &&
    (await contents(path('outside.md'))).includes('nested/new/'), 'folder move updates inbound and outbound references');
  assert.equal(await contents(path('outside.md')), shared.replace('新名称.assets', 'nested/new/taken.assets%201') + '\n\n`' + shared + '`');
  assert.ok((await contents(path('nested/new/taken.md'))).includes('./taken.assets%201/图.png'));
  await rename('nested/new/taken.md', 'restored.md');
  await waitFor(async () => (await contents(path('outside.md'))).includes('./restored.assets/图.png'), 'rename after collision');
  assert.equal((await vscode.workspace.fs.readDirectory(path('restored.assets'))).length, 5);
  assert.equal(await contents(path('nested/new/taken.assets/图.png')), 'preserve');
  console.log('ATTACHMENTS HOST PASS: paste, drop, undo/redo, previews, rename, shared references, collisions and folder moves.');
}
