import * as vscode from 'vscode';
import assert from 'node:assert/strict';
import type { WikiSuggestion } from '../core/preview/wikiIndex';

export async function testWiki(api: any, root: vscode.Uri, waitFor: (f: () => boolean | Promise<boolean>, name: string) => Promise<void>) {
  const source = vscode.Uri.joinPath(root, 'Wiki.md');
  const folder = vscode.Uri.joinPath(root, '笔记');
  const other = vscode.workspace.workspaceFolders?.[1];
  const topic = '章节 1';
  const target = vscode.Uri.joinPath(folder, topic + '.markdown');
  const destination = '# Introduction\n\n' + 'Body text\n\n'.repeat(90) + '## 子标题\n\nbody';
  const token = '[[章节 1#子标题|别名]]';
  const text = token + '\n\n[[#本页|当前]]\n\n## 本页\n\nstart ';
  const write = (uri: vscode.Uri, value: string) => vscode.workspace.fs.writeFile(uri, Buffer.from(value));
  await vscode.workspace.fs.createDirectory(folder);
  await write(target, destination);
  await write(source, text);
  if (other) await write(vscode.Uri.joinPath(other.uri, '章节 1.md'), 'other');
  const key = source.toString();
  const query = (term: string): Promise<WikiSuggestion[]> => api.testWiki(key, term);
  assert.deepEqual(await query('章节'), [{ label: topic, target: topic, path: '笔记/章节 1.markdown' }]);
  assert.equal((await query('章节 1#子'))[0]?.target, '章节 1#子标题');
  if (other) assert.equal((await api.testWiki(vscode.Uri.joinPath(other.uri, '章节 1.md').toString(), '章节'))[0].path, '章节 1.md');
  const duplicate = vscode.Uri.joinPath(root, '章节 1.md'), renamed = vscode.Uri.joinPath(root, '改名.md');
  await write(duplicate, 'Root note');
  await waitFor(async () => (await query('章节')).length === 2, 'incremental create');
  assert.deepEqual((await query('章节')).map(x => x.target), ['./章节 1','笔记/章节 1'].sort());
  await vscode.workspace.fs.rename(duplicate, renamed);
  await waitFor(async () => (await query('改名')).length === 1 && (await query('章节'))[0].target === topic, 'incremental rename');
  await vscode.workspace.fs.delete(renamed);
  await waitFor(async () => (await query('改名')).length === 0, 'incremental delete');
  console.log('WIKI INDEX PASS', { multiRoot: !!other });
  const active = () => api.modeStatus().uri;
  const mounted = (uri: string) => api.editorStatus().find((s: any) => s.uri === uri && s.mounted);
  const reopen = async () => {
    await vscode.commands.executeCommand('vscode.openWith', source, 'paraflow.editor', { preview: false });
    await waitFor(() => active() === key && !!mounted(key), 'Wiki source activated');
  };
  const check = async () => {
    await waitFor(() => !!active() && !!mounted(active()) && vscode.Uri.parse(active()).with({ fragment: '' }).toString() === target.toString(), 'Wiki destination active');
    const id = active();
    const start = destination.indexOf('## 子');
    await waitFor(async () => {
      const { selection } = JSON.parse(await api.testDocument(id));
      return selection.head >= start && selection.head < start + '## 子标题'.length;
    }, 'matched Wiki heading');
    assert.deepEqual(mounted(id).errors, []);
  };
  const edit = async (action: object = {}) => JSON.parse(await api.testDocument(key, action));
  await reopen();
  await edit({ position: text.indexOf('start'), link: { label: '当前', live: true } });
  const local = (await edit()).selection.head, start = text.indexOf('## 本页');
  console.log('WIKI local heading', local, start);
  assert.ok(local >= start && local < start + '## 本页'.length, 'local heading in live mode');
  await edit({ position: text.indexOf('start'), link: { label: '别名', live: true } });
  await check();
  await reopen();
  await vscode.commands.executeCommand('paraflow.reading');
  await waitFor(() => api.modeStatus().mode === 'ReadingView', 'reading');
  await edit({ link: { label: '别名' } });
  await check();
  await reopen();
  await vscode.commands.executeCommand('paraflow.source');
  await waitFor(() => api.modeStatus().mode === 'SourceMode', 'source');
  await edit({ position: text.indexOf('start'), link: { label: token, live: true, source: true } });
  await check();
  console.log('WIKI LINKS PASS: Live, Reading, Source');
  await reopen();
  const complete = async (action: object, label: string, accept: string) => {
    await edit(action);
    await waitFor(async () => {
      const state = await edit({ completions: true });
      return state.focus.includes('cm-content') && state.selectedCompletion === label;
    }, 'Wiki completion ready for ' + accept + ' · ' + label);
    return (await edit({ key: accept })).text as string;
  };
  // The tab can be active before VS Code has handed keyboard focus back to its iframe.
  await edit({ position: text.length });
  await waitFor(async () => {
    const state = await edit();
    return state.focus.includes('cm-content') && state.selection.head === text.length;
  }, 'source caret after following a Wiki link');
  const first = await complete({ input: '[[章节' }, topic, 'Tab');
  assert.equal(first, text + '[[章节 1]]');
  await vscode.commands.executeCommand('paraflow.live');
  await waitFor(() => api.modeStatus().mode === 'LivePreview', 'live');
  const second = await complete({ position: first.length - 2, input: '#子' }, '子标题', 'Enter');
  assert.equal(second, text + '[[章节 1#子标题]]');
  const third = await complete({ position: 2, selectionEnd: 6, input: '章节' }, topic, 'Enter');
  assert.equal(third, second, 'completion preserves suffix and alias');
  const localLink = await complete({ position: third.length, input: ' [[#本' }, '本页', 'Tab');
  assert.equal(localLink, third + ' [[#本页]]');
  assert.deepEqual(mounted(key).errors, []);
  await vscode.commands.executeCommand('workbench.action.files.save');
  const doc = await vscode.workspace.openTextDocument(source);
  await waitFor(() => !doc.isDirty, 'wiki saved');
  assert.equal(doc.getText(), localLink);
  const tabs = vscode.window.tabGroups.all.flatMap(group => group.tabs).filter(tab =>
    tab.input instanceof vscode.TabInputCustom && [key, target.toString()].includes(tab.input.uri.with({ fragment: '' }).toString()));
  await vscode.window.tabGroups.close(tabs);
  console.log('WIKI HOST PASS: incremental index, aliases, headings, three modes and completion.');
}
