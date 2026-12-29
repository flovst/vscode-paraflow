import * as vscode from 'vscode';
import assert from 'node:assert/strict';
import { SourceNavigation } from '../src/extension/navigation';

export async function testLinks(api: any, root: vscode.Uri, waitFor: (f: () => boolean | Promise<boolean>, name: string) => Promise<void>) {
  const source = vscode.Uri.joinPath(root, 'reading-links.md');
  const filename = '链接 10%20#2.md';
  const target = vscode.Uri.joinPath(root, filename);
  const cross = encodeURIComponent(filename) + '#' + encodeURIComponent('公式 1');
  const again = encodeURIComponent(filename) + '#' + encodeURIComponent('公式-2');
  // Place every target more than one viewport away from its predecessor.
  const pad = 'Filler paragraph.\n\n'.repeat(90);
  const text = [
    '[first](#A%20B) [second](#a-b-1) [chinese](#公式%201) [cross][ref] [again](' + again + ') 回注[^中文]',
    '[ref]: ' + cross, pad, '## A B', pad, '## A B', pad, '## 公式 1', pad, '[^中文]: Footnote text',
  ].join('\n\n');
  const destination = '# Other file\n\n' + pad + '## 公式 1\n\n' + pad + '## 公式 2\n\n' + pad;
  await vscode.workspace.fs.writeFile(source, Buffer.from(text));
  await vscode.workspace.fs.writeFile(target, Buffer.from(destination));
  const key = source.toString();
  const mounted = (uri: string) => api.editorStatus().find((s: any) => s.uri === uri && s.mounted);
  // Exercise the ordinary (non-proposed) command path on a real native search selection.
  const hitFile = vscode.Uri.joinPath(root, 'native-search.markdown');
  const hitText = '# Search\r\n\r\n' + pad.replaceAll('\n', '\r\n') + '中文💡 [Repeat](Repeat.md) **Repeat**\r\n';
  await vscode.workspace.fs.writeFile(hitFile, Buffer.from(hitText));
  const native = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(hitFile), { preview: false });
  const start = hitText.indexOf('Repeat.md');
  native.selection = new vscode.Selection(native.document.positionAt(start), native.document.positionAt(start + 6));
  const hitKey = hitFile.toString(), offset = hitText.replaceAll('\r\n', '\n').indexOf('Repeat.md');
  // Replay a cold panel and a cancelled preview without requiring a proposed API in the VSIX.
  const posts: any[] = [], state = { mounted: false };
  const navigation = new SourceNavigation(native.document, { postMessage: async m => posts.push(m) > 0 }, state);
  const token = new vscode.CancellationTokenSource();
  const backwards = new vscode.Selection(native.selection.end, native.selection.start);
  navigation.revealRange(native.selection, {}, token.token);
  navigation.revealRange(backwards, { selection: backwards, preserveFocus: true }, token.token);
  assert.equal(posts.length, 0);
  state.mounted = true;
  navigation.mounted();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].preserveFocus, true);
  assert.deepEqual(posts[0].selection, { anchor: offset + 6, head: offset });
  navigation.update({ selection: posts[0].selection });
  assert.ok(navigation.selection?.isEqual(backwards));
  const saved = navigation.captureViewState();
  navigation.revealRange(native.selection, {}, token.token);
  assert.equal(posts[1].preview, offset);
  assert.equal(posts[1].selection, undefined);
  token.cancel();
  navigation.restoreViewState(saved, token.token);
  assert.equal(posts.length, 2, 'cancelled restore does not change the panel');
  navigation.dispose();
  token.dispose();
  await vscode.commands.executeCommand('paraflow.live');
  await waitFor(() => api.modeStatus().uri === hitKey && !!mounted(hitKey), 'native result opens LivePreview');
  await waitFor(async () => {
    const { selection, visibleHit } = JSON.parse(await api.testDocument(hitKey));
    return selection.anchor === offset && selection.head === offset + 6 && visibleHit === 'Repeat';
  }, 'selection in hidden link destination survives CRLF and emoji');
  assert.equal(native.document.isDirty, false);
  assert.equal(Buffer.from(await vscode.workspace.fs.readFile(hitFile)).toString(), hitText);
  assert.deepEqual(mounted(hitKey).errors, []);
  await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
  console.log('FIND HOST PASS: native Markdown selection opens at the exact LF offsets.');
  await vscode.commands.executeCommand('vscode.openWith', source, 'paraflow.editor', { preview: false });
  await waitFor(() => api.modeStatus().uri === key && !!mounted(key), 'link source mounted');
  const sourcePanel = mounted(key);
  assert.equal(vscode.window.tabGroups.activeTabGroup.activeTab?.isPreview, false, 'source is a regular tab');
  const position = text.indexOf('Filler');
  for (const [label, at] of [
    ['first', text.indexOf('## A B')], ['second', text.lastIndexOf('## A B')], ['chinese', text.indexOf('## 公式 1')],
  ] as const) {
    await api.testDocument(key, { position, link: { label, live: true } });
    const result = JSON.parse(await api.testDocument(key));
    assert.equal(result.text, text);
    assert.ok(result.selection.head >= at && result.selection.head <= text.indexOf('\n', at),
      label + ' Ctrl+click expected heading at ' + at + ', got ' + result.selection.head);
  }
  await api.testDocument(key, { position });
  console.log('LINKS LIVE PASS: Webview Ctrl+click events reach spaced, duplicate and Chinese headings.');
  await vscode.commands.executeCommand('paraflow.reading');
  await waitFor(() => api.modeStatus().mode === 'ReadingView', 'link source in reading mode');
  const anchor = text.indexOf('A%20B');
  const hidden = JSON.parse(await api.testDocument(key, { sourceMatch: { anchor, head: anchor + 5 } }));
  assert.equal(hidden.visibleHit, 'A%20B');
  assert.equal(hidden.excerptBelowText, true, 'reading excerpt leaves the article visible and clickable');
  const click = async (label: string, id?: string) =>
    JSON.parse(await api.testDocument(key, { link: { label, id } }));
  for (const [label, id] of [
    ['first', 'a-b'], ['second', 'a-b-1'], ['chinese', '公式-1'],
    ['footnote', 'fn-' + encodeURIComponent('中文')], ['backref', 'fnref-' + encodeURIComponent('中文')],
  ]) {
    const result = await click(label, 'user-content-' + id);
    assert.notEqual(result.before, result.after, label + ' scrolls the article');
    assert.ok(result.top >= -1 && result.top < result.height, label + ' target visible ' + JSON.stringify(result));
  }
  assert.deepEqual(mounted(key).errors, []);
  console.log('LINKS READING PASS: spaces, duplicate heading, Chinese heading and Chinese footnote round trip.');

  assert.equal((await click('cross')).href, cross, 'the filename and fragment are encoded once');
  const matches = (uri: vscode.Uri) => uri.with({ fragment: '' }).toString() === target.toString();
  await waitFor(() => {
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    return tab instanceof vscode.TabInputCustom && tab.viewType === 'paraflow.editor' && matches(tab.uri);
  }, 'cross-file link opens the literal percent and hash in the filename');
  const active = () => api.modeStatus().uri;
  await waitFor(() => !!active() && matches(vscode.Uri.parse(active())) && !!mounted(active()), 'link target mounted');
  const targetKey = active(), targetPanel = mounted(targetKey);
  const read = async () => JSON.parse(await api.testDocument(targetKey));
  const checkVisible = async (label: string, live: boolean) => {
    const result = JSON.parse(await api.testDocument(targetKey, { link: { inspect: true, live, label } }));
    console.log('LINKS VIEWPORT', label, live ? 'live' : 'reading', result);
    assert.ok(result.top >= -1 && result.top < result.height, label + ' visible in the target viewport');
  };
  const first = await read();
  console.log('LINKS CROSS CHECK', targetKey, 'expected heading', destination.indexOf('## 公式 1'), 'first selection', first.selection);
  const checkHeading = async (title: string) => {
    const heading = destination.indexOf(title);
    await waitFor(async () => {
      const { selection } = await read();
      return selection.head >= heading && selection.head <= heading + title.length;
    }, 'cross-file link places the caret on ' + title);
    await checkVisible(title.slice(3), true);
    const panels = api.editorStatus().filter((s: { uri: string }) => matches(vscode.Uri.parse(s.uri)));
    assert.equal(panels.length, 1, 'only one ParaFlow panel exists for the target file');
    assert.ok(panels[0] === targetPanel, 'the same target panel handles both fragments');
    assert.ok(mounted(key) === sourcePanel, 'following the link preserves the source panel');
  };
  await checkHeading('## 公式 1');

  await vscode.commands.executeCommand('vscode.openWith', source, 'paraflow.editor', { preview: false });
  await waitFor(() => active() === key, 'source reactivated');
  await vscode.commands.executeCommand('paraflow.live');
  await waitFor(() => api.modeStatus().mode === 'LivePreview', 'source ready for Ctrl+click');
  await api.testDocument(key, { position, link: { label: 'again', live: true } });
  await waitFor(() => active() === targetKey, 'second link reactivates the existing target');
  await checkHeading('## 公式 2');
  const result = await read();
  assert.equal(result.text, destination);
  await vscode.commands.executeCommand('paraflow.reading');
  await waitFor(() => api.modeStatus().mode === 'ReadingView', 'target switched to reading mode');
  await vscode.commands.executeCommand('vscode.openWith', source, 'paraflow.editor', { preview: false });
  await waitFor(() => active() === key, 'source ready for a reading-mode destination');
  await api.testDocument(key, { position, link: { label: 'cross', live: true } });
  await waitFor(() => active() === targetKey && api.modeStatus().mode === 'ReadingView', 'target remains in reading mode');
  await checkVisible('公式 1', false);
  assert.ok(mounted(targetKey) === targetPanel);
  assert.deepEqual(sourcePanel.errors, []);
  assert.deepEqual(mounted(targetKey).errors, []);
  for (const [uri, expected] of [[source, text], [target, destination]] as const) {
    assert.equal((await vscode.workspace.openTextDocument(uri)).isDirty, false);
    assert.equal(Buffer.from(await vscode.workspace.fs.readFile(uri)).toString(), expected);
  }
  console.log('LINKS HOST PASS: Reading and Live Preview reached both headings in one target panel.', result.selection);
  const tabs = vscode.window.tabGroups.all.flatMap(group => group.tabs).filter(tab =>
    tab.input instanceof vscode.TabInputCustom && [key, targetKey].includes(tab.input.uri.toString()));
  await vscode.window.tabGroups.close(tabs);
}
