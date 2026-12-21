import * as vscode from 'vscode';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export async function testHtmlBlocks(api: any, root: vscode.Uri, waitFor: (f: () => boolean | Promise<boolean>, name: string) => Promise<void>) {
  const uri = vscode.Uri.joinPath(root, 'HTML.md'), key = uri.toString();
  const clip = await readFile(path.resolve(__dirname, '../docs/features/assets/videos/paragraph/paragraph.mp4'));
  await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(root, '视频 1.mp4'), clip);
  const text = [
    '# Media', '<video src="视频 1.mp4" controls=""></video>',
    '<details>\n<summary>Build</summary>', '**Text**', '```sh\npnpm run build\n```', '</details>', 'After',
  ].join('\n\n');
  await vscode.workspace.fs.writeFile(uri, Buffer.from(text));
  const doc = await vscode.workspace.openTextDocument(uri);
  const inspect = async (action = 'inspect') => JSON.parse(await api.testDocument(key, { htmlPreview: action }));
  await vscode.commands.executeCommand('vscode.openWith', uri, 'paraflow.editor', { preview: false });
  await waitFor(() => api.modeStatus().uri === key && api.editorStatus().some((s: any) => s.uri === key && s.mounted), 'video fixture');
  for (const mode of ['live', 'reading']) {
    await vscode.commands.executeCommand('paraflow.' + mode);
    await waitFor(async () => (await inspect()).controls, mode + ' video controls');
    const before = await inspect();
    assert.equal(before.hiddenPlaying, false);
    assert.equal(before.opened, false);
    assert.equal(before.error, undefined);
    await inspect('play');
    await waitFor(async () => (await inspect()).time > 0.05, mode + ' playback');
    const after = await inspect();
    assert.ok(after.width > 0);
    assert.equal(after.opened, true);
    assert.equal(after.bold, 'Text');
    assert.match(after.code, /pnpm run build/);
    console.log('HTML', mode, after.width, after.time, 'seconds, Markdown details expanded');
  }
  await vscode.commands.executeCommand('paraflow.source');
  const source = await inspect();
  assert.equal(source.controls, undefined);
  assert.equal(source.hiddenPlaying, false);
  assert.equal(source.text, text);
  assert.equal(doc.isDirty, false);
  assert.equal(doc.getText(), text);
  await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
}
