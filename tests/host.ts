import { testSettingsAndExternal, stress } from './host-settings';
import * as vscode from 'vscode';
import * as assert from 'node:assert/strict';
import { testModes } from './host-modes';
import { testLinks } from './host-links';
import { testWiki } from './host-wiki';
import { testMermaid } from './host-mermaid';
import { testHtmlBlocks } from './host-html-blocks';
import { testAttachments } from './host-attachments';
import { testContextMenu } from './host-context';
import { testMath } from './host-math';
import { testTyping } from './host-typing';
import { testDocumentTail } from './host-document-tail';
import { testTableCaret } from './host-table-caret';
export async function run() {
  const extension = vscode.extensions.getExtension('flovst.paraflow');
  assert.ok(extension, 'ParaFlow registered in the isolated host');
  const api = await extension.activate();
  assert.equal((await vscode.commands.getCommands()).includes('paraflow.open'), false, 'No separate ParaFlow opening command');
  const root = vscode.workspace.workspaceFolders![0].uri;
  const uri = vscode.Uri.joinPath(root, 'host-sync.md');
  const original = '\uFEFF# 宿主测试\r\n\r\n- 一😀\r\n';
  await vscode.workspace.fs.writeFile(uri, Buffer.from(original));
  const document = await vscode.workspace.openTextDocument(uri);
  assert.equal(document.eol, vscode.EndOfLine.CRLF);
  // Match VS Code's native default-editor choice, scoped to this disposable workspace.
  await vscode.workspace.getConfiguration('workbench').update('editorAssociations', { '*.md': 'paraflow.editor', '*.markdown': 'paraflow.editor' }, vscode.ConfigurationTarget.Workspace);
  // Keep this document alive while the other suites open preview tabs.
  await vscode.commands.executeCommand('vscode.open', uri, { preview: false });
  for (let attempt = 0; attempt < 80; attempt++) {
    const state = api.editorStatus().find((value: { uri: string }) => value.uri === uri.toString());
    if (state?.mounted || state?.errors.length) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const customTab = vscode.window.tabGroups.all.flatMap(group => group.tabs).some(tab => tab.input instanceof vscode.TabInputCustom && tab.input.viewType === 'paraflow.editor');
  assert.ok(customTab, 'Ordinary Markdown open resolves to the selected default ParaFlow editor');
  const state = api.editorStatus().find((value: { uri: string }) => value.uri === uri.toString());
  assert.ok(state?.mounted, 'Webview editor mounted successfully');
  assert.deepEqual(state.errors, [], 'No editor runtime errors');
  const waitFor = async (condition: () => boolean | Promise<boolean>, label: string) => {
    const start = performance.now();
    while (performance.now() - start < 15000) {
      if (await condition()) {
        if (performance.now() - start > 6000) console.log('Slow host operation', label, Math.round(performance.now() - start), 'ms');
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    console.error('Host timeout', label, api.modeStatus(), api.editorStatus());
    assert.fail(label);
  };
  if (process.env.PARAFLOW_STRESS) { await stress(api,root,waitFor); return; }
  if (process.env.PARAFLOW_TEST_TYPING) { await testTyping(api,root,waitFor); return; }
  if (process.env.PARAFLOW_MODES_ONLY) { await testModes(api,root,waitFor); return; }
  if (process.env.PARAFLOW_LINKS_ONLY) { await testLinks(api,root,waitFor); return; }
  const features = {
    PARAFLOW_WIKI_ONLY: testWiki, PARAFLOW_MERMAID_ONLY: testMermaid,
    PARAFLOW_HTML_ONLY: testHtmlBlocks,
    PARAFLOW_ATTACHMENTS_ONLY: testAttachments, PARAFLOW_CONTEXT_ONLY: testContextMenu,
  };
  const selected = Object.entries(features).filter(([flag]) => process.env[flag]);
  if (selected.length) {
    for (const [, runFeature] of selected) await runFeature(api,root,waitFor);
    return;
  }
  if (process.env.PARAFLOW_MATH_ONLY) { await testMath(api,root,waitFor); return; }
  if (process.env.PARAFLOW_SETTINGS_ONLY) { await testSettingsAndExternal(api,root,waitFor); return; }
  if (process.env.PARAFLOW_TEST_TABLE_CARET_ONLY === '1') { await testTableCaret(api, root, waitFor); return; }
  if (process.env.PARAFLOW_TEST_DOCUMENT_TAIL_ONLY === '1') { await testDocumentTail(api, root, waitFor); return; }
  await testSettingsAndExternal(api,root,waitFor);
  await testLinks(api,root,waitFor);
  for (const runFeature of Object.values(features)) await runFeature(api,root,waitFor);
  await testMath(api,root,waitFor);
  await testTableCaret(api, root, waitFor);
  await vscode.commands.executeCommand('vscode.openWith',uri,'paraflow.editor');
  await waitFor(() => api.modeStatus().uri === uri.toString() &&
    api.editorStatus().some((s: any) => s.uri === uri.toString() && s.mounted), 'sync editor active after table tests');
  assert.equal(document.isClosed, false);
  assert.ok((await vscode.commands.getCommands()).includes('paraflow.chooseTheme'));
  const appearanceVersion = document.version;
  for (const theme of ['github', 'newsprint', 'night', 'pixyll', 'whitey', 'vscode']) {
    await vscode.workspace.getConfiguration('paraflow', uri).update('theme', theme, vscode.ConfigurationTarget.Workspace);
    await waitFor(async () => JSON.parse(await api.testDocument(uri.toString(), {settings:true})).theme === theme, 'applied theme ' + theme);
    assert.equal(document.version, appearanceVersion, 'theme changes never edit or dirty the document');
    assert.deepEqual(api.editorStatus().find((s: { uri: string }) => s.uri === uri.toString()).errors, []);
  }
  const files = vscode.workspace.getConfiguration('files', uri);
  await files.update('autoSave', 'off', vscode.ConfigurationTarget.Workspace);
  await api.testEdit(uri.toString(), '\nLP连续输入中文😀');
  assert.ok(document.getText().includes('LP连续输入中文😀'), 'CM transaction reaches TextDocument');
  await waitFor(() => document.isDirty, 'autoSave off leaves LP changes dirty');
  await vscode.commands.executeCommand('paraflow.save');
  await waitFor(() => !document.isDirty, 'LP native-menu save completes');
  assert.ok(Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8').includes('LP连续输入中文😀'));
  await vscode.commands.executeCommand('paraflow.undo');
  await waitFor(() => !document.getText().includes('LP连续输入中文😀'), 'Undo while LP is active');
  await vscode.commands.executeCommand('paraflow.redo');
  await waitFor(() => document.getText().includes('LP连续输入中文😀'), 'Redo while LP is active');
  await files.update('autoSaveDelay', 150, vscode.ConfigurationTarget.Workspace);
  await files.update('autoSave', 'afterDelay', vscode.ConfigurationTarget.Workspace);
  await api.testEdit(uri.toString(), '\nLP自动保存');
  await waitFor(async () => Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8').includes('LP自动保存'), 'VS Code afterDelay saves LP changes');
  await files.update('autoSave', 'onFocusChange', vscode.ConfigurationTarget.Workspace);
  const other = vscode.Uri.joinPath(root, 'focus-target.txt');
  await vscode.workspace.fs.writeFile(other, Buffer.from('focus target'));
  const focusOther = async () => vscode.window.showTextDocument(await vscode.workspace.openTextDocument(other));
  const onDisk = async (text: string) => Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8').includes(text);
  // Change tabs again as soon as the previous write is visible on disk.
  // Its save event can arrive after the next input has been acknowledged.
  for (const round of [1, 2]) {
    const normal = 'LP切标签保存' + round, deferred = 'LP失焦后收尾' + round;
    await api.testEdit(uri.toString(), '\n' + normal);
    await focusOther();
    await waitFor(() => onDisk(normal), 'VS Code onFocusChange saves LP changes');
    await api.testEdit(uri.toString(), '\n' + deferred, 0, true);
    await waitFor(() => api.modeStatus().uri === uri.toString(), 'focus save starts in the active custom editor');
    assert.ok(!document.getText().includes(deferred), 'deferred input waits for focus change');
    await focusOther();
    await waitFor(() => document.getText().includes(deferred), 'focus change flushes deferred input to TextDocument');
    await waitFor(() => onDisk(deferred), 'focus save writes the new version to disk');
  }
  await files.update('autoSave', 'off', vscode.ConfigurationTarget.Workspace);
  await api.testEdit(uri.toString(), '\nLP禁用保存后收尾', 0, true);
  await waitFor(()=>api.modeStatus().uri===uri.toString(), 'focus with autoSave off starts in the active custom editor');
  await focusOther();
  await waitFor(() => document.getText().includes('LP禁用保存后收尾'), 'Deferred input still synchronizes with autoSave off');
  // The host can deliver the new text before it delivers the dirty-state change.
  await waitFor(() => document.isDirty, 'Deferred focus completion respects autoSave off');
  assert.equal(await onDisk('LP禁用保存后收尾'), false);
  await document.save();
  await api.testEdit(uri.toString());
  await api.testEdit(uri.toString(), '\n原生保存全部正文');
  await api.testEdit(uri.toString(), '\n原生保存全部末尾', 0, true);
  await vscode.commands.executeCommand('workbench.action.files.saveAll');
  await waitFor(async () => Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8').includes('原生保存全部末尾'), 'Native Save All includes pending LP input');
  console.log('LP HOST PASS: actual Webview CM transaction → TextDocument, LP menu save/undo/redo, native autoSave off/afterDelay/onFocusChange. Not OS keyboard or IME simulation.');
  await api.testEdit(uri.toString(), '\n超时保存正文');
  await api.testEdit(uri.toString(), '\n超时后中文末尾', 0, 1800);
  await vscode.commands.executeCommand('workbench.action.files.saveAll');
  await waitFor(async () => Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8').includes('超时后中文末尾'), 'Timed-out manual Save All completes after actual input settlement with autoSave off');
  await waitFor(() => !document.isDirty, 'Late manual save clears dirty state');
  console.log('LATE SAVE HOST PASS: manual Save All retains its intent past 1.2s; late input reaches disk with autoSave off.');
  const edit = new vscode.WorkspaceEdit();
  edit.insert(uri, new vscode.Position(2, 5), '宿主标记');
  assert.equal(await vscode.workspace.applyEdit(edit), true);
  assert.ok(document.getText().includes('宿主标记'));
  assert.equal(await document.save(), true);
  const saved = Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8');
  assert.ok(saved.startsWith('\uFEFF')); assert.ok(saved.includes('宿主标记'));
  assert.equal(saved.replace(/\r\n/g, '').includes('\n'), false, 'CRLF preserved');
  await vscode.commands.executeCommand('vscode.openWith', uri, 'default');
  await vscode.commands.executeCommand('undo');
  assert.equal(document.getText().includes('宿主标记'), false, 'VS Code undo restores the shared document');
  await vscode.commands.executeCommand('redo');
  assert.equal(document.getText().includes('宿主标记'), true);
  await document.save();
  await vscode.commands.executeCommand('vscode.openWith', uri, 'paraflow.editor');
  await waitFor(() => api.editorStatus().some((s: { uri: string; mounted: boolean }) => s.uri === uri.toString() && s.mounted), 'LP reopen mounted');
  const reopened = await api.testEdit(uri.toString());
  assert.equal(reopened, document.getText().replace(/\r\n/g, '\n'), 'Saved text survives LP close/reopen');
  await vscode.commands.executeCommand('paraflow.sourceBeside');
  await waitFor(() => {
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    return input instanceof vscode.TabInputText && input.uri.toString() === uri.toString();
  }, 'Source beside completes activation of the native text tab');
  assert.ok(vscode.window.tabGroups.all.some(g => g.tabs.some(t => t.input instanceof vscode.TabInputCustom)), 'Source beside retains LP');
  await api.testEdit(uri.toString());
  await waitFor(() => vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputCustom, 'LP is active before splitting');
  await vscode.commands.executeCommand('workbench.action.splitEditorRight');
  await waitFor(() => api.editorStatus().filter((s: { uri: string; mounted: boolean }) => s.uri === uri.toString() && s.mounted).length >= 2, 'Second LP mounted');
  await api.testEdit(uri.toString(), '\n第一视图追加', 0);
  await waitFor(async () => (await api.testEdit(uri.toString(), undefined, 1)).includes('第一视图追加'), 'Second LP receives first LP edit');
  await api.testEdit(uri.toString(), '\n第二视图追加', 1);
  await waitFor(async () => (await api.testEdit(uri.toString(), undefined, 0)).includes('第二视图追加'), 'First LP receives second LP edit');
  await document.save();
  console.log('MULTIVIEW HOST PASS: LP close/reopen, native source beside retains LP, two LP views exchange edits in both directions.');
  const recoveryUri = vscode.Uri.joinPath(root, 'pending-input.md');
  const recoverySource = '# Input recovery\n\nOriginal source\n';
  await vscode.workspace.fs.writeFile(recoveryUri, Buffer.from(recoverySource));
  await vscode.commands.executeCommand('vscode.openWith', recoveryUri, 'paraflow.editor');
  await waitFor(() => api.editorStatus().some((s: { uri: string; mounted: boolean }) => s.uri === recoveryUri.toString() && s.mounted), 'Recovery fixture mounted');
  await api.testInput(recoveryUri.toString(), 'compositionstart', '');
  await api.testInput(recoveryUri.toString(), 'compositionupdate', 'UnfinishedPinyin-ni');
  await waitFor(async () => (await api.testInputFiles(recoveryUri.toString())).some((file: vscode.Uri) => file.path.endsWith('.txt')), 'Preedit is persisted before any compositionend');
  const copies = await api.testInputFiles(recoveryUri.toString());
  const durable = Buffer.from(await vscode.workspace.fs.readFile(copies.find((file: vscode.Uri) => file.path.endsWith('.txt')))).toString('utf8');
  assert.ok(durable.includes('UnfinishedPinyin-ni') && durable.includes(recoverySource));
  assert.equal(Buffer.from(await vscode.workspace.fs.readFile(recoveryUri)).toString('utf8'), recoverySource, 'Preedit checkpoint does not alter the original Markdown');
  // Dispose without an end event, then reopen: the recovery must survive the Webview.
  const recoveryTab = vscode.window.tabGroups.all.flatMap(group => group.tabs).find(tab => tab.input instanceof vscode.TabInputCustom && tab.input.uri.toString() === recoveryUri.toString());
  assert.ok(recoveryTab);
  await vscode.window.tabGroups.close(recoveryTab);
  assert.ok((await api.testInputFiles(recoveryUri.toString())).length);
  await vscode.commands.executeCommand('vscode.openWith', recoveryUri, 'paraflow.editor');
  await waitFor(() => api.editorStatus().some((s: { uri: string; mounted: boolean }) => s.uri === recoveryUri.toString() && s.mounted), 'Recovery fixture reopened');
  await api.testInput(recoveryUri.toString(), 'compositionstart', '');
  await api.testInput(recoveryUri.toString(), 'compositionupdate', 'SecondPreedit');
  await waitFor(async () => (await api.testInputFiles(recoveryUri.toString())).filter((f: vscode.Uri) => f.path.endsWith('.txt')).length === 2, 'Second view owns a separate recovery copy');
  await api.testInput(recoveryUri.toString(), 'compositionend', 'SecondPreedit');
  await waitFor(async () => (await api.testInputFiles(recoveryUri.toString())).length === 1, 'Successful input sync clears only its own copy');
  await vscode.commands.executeCommand('paraflow.recoverInput');
  await waitFor(() => !!vscode.window.activeTextEditor?.document.getText().includes('UnfinishedPinyin-ni'), 'Native recovery command opens the preserved preedit');
  console.log('INPUT RECOVERY HOST PASS: Webview preedit -> disk, close without end -> reopen, completed input cleanup, independent view copies, native recovery command.');
  await testModes(api, root, waitFor);
  await testDocumentTail(api, root, waitFor);
  console.log('HOST PASS: native default editor association, no separate opening command, mount, WorkspaceEdit, save, CRLF/BOM, undo and redo');
}
