import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Window } from 'happy-dom';
const pkg = JSON.parse(await fs.readFile('package.json', 'utf8'));
const { submenus, commands, menus, keybindings } = pkg.contributes;
for (const [action, key] of [['bold','b'],['italic','i'],...[1,2,3,4,5,6].map(n=>['heading-'+n,n])]) {
  const binding = keybindings.find(item => item.command === 'paraflow.context.'+action);
  assert.equal(binding.key, 'ctrl+'+key);
  assert.match(binding.when,/paraflow\.formatFocus/);
}
for (const binding of keybindings) assert.match(binding.when,/!terminalFocus && !inQuickOpen/);
const titles = await Promise.all(['package.nls.json', 'package.nls.zh-cn.json'].map(async file => JSON.parse(await fs.readFile(file, 'utf8'))));
const contextItems = menus['webview/context'];
assert.deepEqual(contextItems.filter(item => item.submenu).map(item => item.submenu),
  ['paraflow.context.text', 'paraflow.context.paragraph', 'paraflow.context.insert']);
for (const { id, label } of submenus) {
  assert.ok(menus[id].length > 0);
  for (const language of titles) assert.ok(language[label.slice(1, -1)], label);
}
for (const item of [...contextItems, ...submenus.flatMap(({ id }) => menus[id])]) {
  if (!item.command) continue;
  const command = commands.find(c => c.command === item.command);
  assert.ok(command, item.command);
  for (const language of titles) assert.ok(language[command.title.slice(1, -1)], command.title);
}
const built = await build({ stdin: { contents: 'export { nativeMenu } from "./src/webview/native-menu"; export { editorContextMenu } from "./src/webview/context-menu"; export { attachTableContextMenu } from "./core/editor/features/table/contextMenu";', resolveDir: process.cwd(), loader: 'ts' }, bundle: true, format: 'iife', globalName: 'MenuAdapter', write: false });
const window = new Window({ url: 'https://paraflow.test/', width: 1200, height: 900, settings: { enableJavaScriptEvaluation: true, disableCSSFileLoading: true } });
const document = window.document;
document.body.innerHTML = '<main></main>';
const root = document.querySelector('main');
let source = 'original', executed = 0, restored = 0;
const sent = [], errors = [];
const { nativeMenu, editorContextMenu, attachTableContextMenu } = window.eval(built.outputFiles[0].text + '\nMenuAdapter;');
const adapter = nativeMenu(root, () => source, m => sent.push(m), e => errors.push(e));
function open() {
  const event = new window.CustomEvent('paraflow-editor-context-menu', { bubbles: true, cancelable: true, detail: {
    groups: [[{ label: 'Table', groups: [[{ label: 'Insert row', run: () => executed++ }, { label: 'Disabled', disabled: true, run: () => { throw Error('disabled action'); } }]] }]],
    restoreFocus: () => restored++, location: { x: 0, y: 0 },
  } });
  assert.equal(root.dispatchEvent(event), false, 'native adapter suppresses the webview menu');
  return sent.at(-1);
}
let request = open();
assert.deepEqual(JSON.parse(JSON.stringify(request.items)), [{ id: '0', label: 'Table › Insert row', description: '' }]);
adapter.respond(request.id, '0'); assert.equal(executed, 1); assert.equal(restored, 1);
adapter.respond(request.id, '0'); assert.equal(executed, 1, 'response is single-use');
request = open(); adapter.respond(request.id); assert.equal(restored, 2, 'cancel returns focus');
request = open(); source = 'changed'; adapter.respond(request.id, '0'); assert.equal(executed, 1, 'stale source target rejected');
request = open(); const latest = open(); adapter.respond(request.id, '0'); assert.equal(executed, 1, 'superseded picker rejected');
adapter.respond(latest.id, '0'); assert.equal(executed, 2);
request = open(); root.remove(); adapter.respond(request.id, '0'); assert.equal(executed, 2, 'detached view rejected');
adapter.dispose(); assert.deepEqual(errors, []);
document.body.append(root);
root.innerHTML = '<table><tr><td><div contenteditable="true">Cell</div></td></tr></table><button>More</button>';
const cell = root.querySelector('td'), editable = root.querySelector('[contenteditable]'), more = root.querySelector('button');
// Keyboard invocation still carries screen coordinates. Use the actual
// selection, then let the next pointer invocation target the clicked point.
let point;
const menuBinding = {
  contextState(position) { point = position; return { selection: true, editable: true }; },
  revision: () => 1, viewState: () => ({ selection: { anchor: 0, head: 4 } }),
};
const context = editorContextMenu(root, () => menuBinding, () => 'LivePreview', () => true);
const trigger = () => root.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, clientX: 95, clientY: 560 }));
root.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ContextMenu', bubbles: true }));
trigger();
assert.ok(JSON.parse(root.dataset.vscodeContext).pfSelection);
assert.equal(point, undefined);
trigger();
assert.equal(point.x, 95);
assert.equal(point.y, 560);
context.dispose();
let menuRequest, selectionRestored = false;
root.addEventListener('paraflow-editor-context-menu', event => { event.preventDefault(); menuRequest = event.detail; });
const detach = attachTableContextMenu({ composing: false }, root, {
  more, address: () => ({ row: 0, column: 0 }), selected: () => null,
  focusCell: () => true, currentCell: () => cell,
  captureFocus: () => () => {
    assert.equal(document.activeElement, editable, 'restore DOM focus before restoring cell selection');
    selectionRestored = true;
  },
  groups: () => [[{ label: 'Action', run() {} }]], show() {}, composing: () => false,
  onError: error => { throw error; },
});
editable.focus(); more.focus(); more.click();
assert.ok(menuRequest);
more.blur(); menuRequest.restoreFocus();
assert.equal(document.activeElement, editable, 'native picker cancellation restores cell editor, not the More button');
assert.equal(selectionRestored, true);
detach();

// End-to-end LivePreview HTML table Merge cells / Unmerge cells through native QuickPick:
// verifies window blur from QuickPick and restoreFocus() preserve htmlTableGridSelection,
// supports both empty-cell immediate merge and non-empty-cell confirmMerge, and enables
// Unmerge cells when focused on a single spanned cell.
document.body.innerHTML = '<div id="editor"></div>';
document.body.dataset.katexCss = 'data:text/css,';
document.body.dataset.resourceBase = 'https://paraflow.test/';
const core = window.eval((await fs.readFile('dist/editor-core.js', 'utf8')) + '\nParaFlowEditor;');
let md = '# Merge Test\n\n<table>\n  <thead>\n    <tr><th>Phase</th><th>Module</th></tr>\n  </thead>\n  <tbody>\n    <tr><td>Phase 1</td><td>Editor Core</td></tr>\n    <tr><td></td><td>Host Sync</td></tr>\n  </tbody>\n</table>\n';
let rev = 0;
const subs = new Set(), liveMenus = [], liveErrors = [];
const session = {
  snapshot: () => ({ editorText: md, text: md, revision: rev, lineSeparator: '\n', editingEnabled: true }),
  subscribe: fn => { subs.add(fn); return () => subs.delete(fn); },
  assertCanApply() {}, requestAutomaticSave: async () => 'disabled',
  apply(changes) { for (const c of [...changes].reverse()) md = md.slice(0, c.from) + c.insert + md.slice(c.to); rev++; subs.forEach(fn => fn(session.snapshot())); },
};
const editorEl = document.querySelector('#editor');
const liveAdapter = nativeMenu(editorEl, () => md, m => liveMenus.push(m), e => liveErrors.push(String(e)));
const binding = core.mount('live', editorEl, session, e => liveErrors.push(String(e)), () => {});
await new Promise(resolve => setTimeout(resolve, 100));

// 1. Focus first tbody cell ("Phase 1"), then Shift+Click empty cell below -> 2-cell grid selection
binding.restoreViewState({ selection: { anchor: md.indexOf('Phase 1'), head: md.indexOf('Phase 1') } });
await binding.focus();
await new Promise(resolve => setTimeout(resolve, 30));
let tds = editorEl.querySelectorAll('.paraflow-html-table tbody td');
assert.equal(tds.length, 4);
tds[2].dispatchEvent(new window.PointerEvent('pointerdown', { button: 0, isPrimary: true, shiftKey: true, bubbles: true, cancelable: true }));
window.document.dispatchEvent(new window.PointerEvent('pointerup', { button: 0, isPrimary: true, bubbles: true }));
assert.equal(editorEl.querySelectorAll('.paraflow-html-table [data-grid-selected]').length, 2, '2x1 HTML cells selected');

// Open QuickPick via toolbar "..." button, simulate VS Code QuickPick blurring the webview window, then execute "Merge cells"
const moreTrigger = editorEl.querySelector('.paraflow-html-table .paraflow-table-menu-trigger');
moreTrigger.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
moreTrigger.click();
const mergeMenu = liveMenus.at(-1);
const mergeItem = mergeMenu.items.find(item => item.label === 'Merge cells');
assert.ok(mergeItem, 'Merge cells present in QuickPick');
window.dispatchEvent(new window.Event('blur'));
assert.equal(editorEl.querySelectorAll('.paraflow-html-table [data-grid-selected]').length, 2, 'QuickPick window blur must not clear grid selection');
liveAdapter.respond(mergeMenu.id, mergeItem.id);
assert.match(md, /<td rowspan="2">Phase 1<\/td>/, 'Empty secondary cell merges immediately via QuickPick');
assert.equal(editorEl.querySelectorAll('.paraflow-html-table tbody td').length, 3);

// 2. Focus the single merged cell (no multi-cell drag) and verify "Unmerge cells" is enabled and splits it back
binding.restoreViewState({ selection: { anchor: md.indexOf('Phase 1'), head: md.indexOf('Phase 1') } });
await binding.focus();
await new Promise(resolve => setTimeout(resolve, 30));
assert.equal(editorEl.querySelectorAll('.paraflow-html-table [data-grid-selected]').length, 0, 'single focused merged cell has no grid range');
const mergedTd = editorEl.querySelector('.paraflow-html-table tbody td');
mergedTd.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
const unmergeMenu = liveMenus.at(-1);
const unmergeItem = unmergeMenu.items.find(item => item.label === 'Unmerge cells');
assert.ok(unmergeItem, 'Unmerge cells enabled on single focused merged cell');
window.dispatchEvent(new window.Event('blur'));
liveAdapter.respond(unmergeMenu.id, unmergeItem.id);
assert.doesNotMatch(md, /rowspan="2"/, 'Unmerge cells splits the spanned cell back into 1x1 cells');
assert.equal(editorEl.querySelectorAll('.paraflow-html-table tbody td').length, 4);

// 3. Merge two non-empty cells with confirmMerge=true (default): QuickPick opens inline confirmation prompt, Confirm merge completes
binding.restoreViewState({ selection: { anchor: md.indexOf('Editor Core'), head: md.indexOf('Editor Core') } });
await binding.focus();
await new Promise(resolve => setTimeout(resolve, 30));
tds = editorEl.querySelectorAll('.paraflow-html-table tbody td');
tds[3].dispatchEvent(new window.PointerEvent('pointerdown', { button: 0, isPrimary: true, shiftKey: true, bubbles: true, cancelable: true }));
window.document.dispatchEvent(new window.PointerEvent('pointerup', { button: 0, isPrimary: true, bubbles: true }));
tds[3].dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 15, clientY: 15 }));
const confirmMenu = liveMenus.at(-1);
const confirmMergeItem = confirmMenu.items.find(item => item.label === 'Merge cells');
assert.ok(confirmMergeItem);
window.dispatchEvent(new window.Event('blur'));
liveAdapter.respond(confirmMenu.id, confirmMergeItem.id);
assert.doesNotMatch(md, /rowspan="2"/, 'non-empty merge waits for confirmation when confirmMerge is true');
const confirmBtn = [...editorEl.querySelectorAll('.paraflow-table-menu-panel button')].find(b => b.textContent === 'Confirm merge');
assert.ok(confirmBtn, 'Confirm merge button rendered at top of open menu panel');
confirmBtn.click();
assert.match(md, /<td rowspan="2">Editor Core<\/td>/, 'Confirm merge completes non-empty HTML cell merge');
assert.deepEqual(liveErrors, []);
liveAdapter.dispose();
binding.destroy();
await window.happyDOM.close();
console.log('Native menu: action, cancellation, disabled/stale/superseded/detached targets, and HTML table Merge/Unmerge passed.');
