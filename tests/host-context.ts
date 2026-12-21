import * as vscode from 'vscode';
import assert from 'node:assert/strict';
import { contextActions, type ContextAction } from '../src/shared/context';

export async function testContextMenu(api: any, root: vscode.Uri, waitFor: (f: () => boolean | Promise<boolean>, name: string) => Promise<void>) {
  const commands = await vscode.commands.getCommands();
  for (const action of contextActions) assert.ok(commands.includes('paraflow.context.' + action), action);
  const file = vscode.Uri.joinPath(root, 'Context.md'), key = file.toString();
  const assets = vscode.extensions.getExtension('flovst.paraflow')!.extensionUri;
  await vscode.workspace.fs.copy(vscode.Uri.joinPath(assets, 'assets/icon.png'), vscode.Uri.joinPath(root, 'sample.png'));
  const fence = String.fromCharCode(96).repeat(3);
  let expected = ['Alpha Beta', '', '[link](#Title) and [[Context|Wiki]]', '', '## Title', '', fence + 'js',
    'const z = 1;', fence, '', '> [!note]- Details', '> Inside', '', '![Test](sample.png)', '', 'End'].join('\n');
  await vscode.workspace.fs.writeFile(file, Buffer.from(expected));
  const doc = await vscode.workspace.openTextDocument(file);
  const mounted = () => api.editorStatus().find((s: any) => s.uri === key && s.mounted);
  await vscode.commands.executeCommand('vscode.openWith', file, 'paraflow.editor', { preview: false });
  await waitFor(() => api.modeStatus().uri === key && !!mounted(), 'context source');
  const edit = async (action: object = {}) => JSON.parse(await api.testDocument(key, action));
  const capture = (position?: number, selectionEnd?: number, selector?: string) => edit({ context: { selector }, position, selectionEnd });
  const invoke = async (ctx: object, action: ContextAction) => vscode.commands.executeCommand('paraflow.context.' + action, ctx);
  const change = async (ctx: object, action: ContextAction, value: string) => {
    await invoke(ctx, action);
    expected = value;
    try { await waitFor(() => doc.getText() === value, 'context ' + action); }
    catch (error) { console.log('CONTEXT failure', action, ctx, doc.getText(), await edit()); throw error; }
  };
  const bold = await capture(0, 5);
  assert.ok(bold.pfSelection && bold.pfFormat && bold.pfEditable);
  await change(bold, 'bold', expected.replace('Alpha', '**Alpha**'));
  const stale = await capture(2, 7);
  await edit({position:expected.indexOf('Beta')});
  await invoke(stale, 'italic');
  assert.equal((await edit()).text, expected, 'later selection invalidates the menu');
  const heading = await capture(expected.indexOf('Beta'));
  await change(heading, 'heading-2', '## ' + expected);
  const link = await capture(expected.indexOf('End'), undefined, '.paraflow-live-link');
  assert.equal(link.pfLink, true);
  const wiki = await capture(expected.indexOf('End'), undefined, '.paraflow-live-wiki');
  assert.equal(wiki.pfLink, true);
  const code = await capture(expected.indexOf('const z'));
  assert.ok(code.pfCode && !code.pfFormat);
  const callout = await capture(expected.indexOf('Details'));
  assert.ok(callout.pfCallout && callout.pfFold);
  const at = expected.indexOf('End');
  const insert = await capture(at, at + 3);
  await change(insert, 'insert-link', expected.slice(0, at) + '[End]()');
  assert.equal((await edit()).selection.head, expected.length - 1);
  await vscode.commands.executeCommand('paraflow.source');
  await waitFor(() => api.modeStatus().mode === 'SourceMode', 'source');
  const empty = await capture(expected.length);
  assert.ok(empty.pfFormat && !empty.pfSelection);
  await change(empty, 'insert-wiki-link', expected + '[[]]');
  assert.equal((await edit()).selection.head, expected.length - 2);
  await vscode.commands.executeCommand('paraflow.reading');
  await waitFor(() => api.modeStatus().mode === 'ReadingView', 'reading');
  const read = await capture(undefined, undefined, 'article a[data-paraflow-link]');
  assert.ok(read.pfLink && !read.pfFormat && !read.pfEditable && read.preventDefaultContextMenuItems);
  await invoke(read, 'bold');
  assert.equal((await edit()).text, expected);
  await waitFor(async () => (await edit({ images: true })).images.some(([w]: number[]) => w > 0), 'context image loaded');
  assert.ok((await capture(undefined, undefined, 'article img')).pfImage);
  assert.ok((await capture(undefined, undefined, 'article pre code')).pfCode);
  assert.deepEqual(mounted().errors, []);
  await vscode.commands.executeCommand('workbench.action.files.save');
  await waitFor(() => !doc.isDirty, 'context edits saved');
  assert.equal(doc.getText(), expected);
  console.log('CONTEXT HOST PASS: commands, selection, stale actions, link, code, image, Callout and read-only.');
  await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
}
