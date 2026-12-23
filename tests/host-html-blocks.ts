import * as vscode from 'vscode';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export async function testHtmlBlocks(api: any, root: vscode.Uri, waitFor: (f: () => boolean | Promise<boolean>, name: string) => Promise<void>) {
  const folder = vscode.Uri.joinPath(root, '章节');
  await vscode.workspace.fs.createDirectory(folder);
  const uri = vscode.Uri.joinPath(folder, 'HTML.md');
  const clip = await readFile(path.resolve(__dirname, '../docs/features/assets/videos/paragraph/paragraph.mp4'));
  await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(folder, '视频 1.mp4'), clip);
  await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(root, 'img.svg'),
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="18"><rect width="32" height="18"/></svg>'));
  const text = [
    '# 媒体', '<video src="视频 1.mp4" controls=""></video>',
    'Before', '<details>\n<summary>Build</summary>', '**Text**', '```sh\npnpm run build\n```', '</details>', 'After',
    '![图](../img.svg)',
  ].join('\n\n');
  await vscode.workspace.fs.writeFile(uri, Buffer.from(text));
  // Match a cross-file heading jump. Both the sibling video and the image
  // one directory above must resolve relative to the note, without its fragment.
  await vscode.commands.executeCommand('vscode.open', uri.with({ fragment: '媒体' }), { preview: false });
  await waitFor(() => api.editorStatus().some((s: any) => s.mounted && s.uri === api.modeStatus().uri &&
    vscode.Uri.parse(s.uri).with({ fragment: '' }).toString() === uri.toString()), 'video fixture');
  const key = api.modeStatus().uri;
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.parse(key));
  const inspect = async (action = 'inspect') => JSON.parse(await api.testDocument(key, { htmlPreview: action }));
  for (const mode of ['live', 'reading']) {
    await vscode.commands.executeCommand('paraflow.' + mode);
    await waitFor(async () => (await inspect()).controls, mode + ' video controls');
    const before = await inspect();
    if (mode === 'live') {
      const prior=text.indexOf('Before')+6, next=text.indexOf('After');
      for (const [arrow,position,target] of [['ArrowRight',prior,next],['ArrowDown',prior,next],['ArrowUp',next,prior]] as const) {
        const result=JSON.parse(await api.testDocument(key,{position,key:arrow}));
        assert.equal(result.selection.head,target,'details boundary '+arrow);
        assert.ok(result.cursors.every((cursor:any)=>cursor.height < 40),'no block-height caret');
      }
    }
    assert.equal(before.hiddenPlaying, false);
    assert.equal(before.opened, false);
    assert.equal(before.error, undefined);
    await waitFor(async () => {
      const { images } = JSON.parse(await api.testDocument(key, { images: true }));
      return images.some(([w, h]: number[]) => w === 32 && h === 18);
    }, mode + ' parent-folder image after a heading jump');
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
