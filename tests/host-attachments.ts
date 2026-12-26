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
  console.log('ATTACHMENTS HOST PASS: repeated paste, drop, collisions, undo/redo, reading, reopening and rename.');
}
