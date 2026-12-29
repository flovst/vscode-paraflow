import { readAttachmentRange } from './attachment-range';
import { createTestDriver } from './test-driver';
import type { ParaFlowMode, ViewPosition } from '../shared/modes';
import { DocumentSync, isHostCommand, mapSelection, type ClientMessage, type Draft, type Snapshot, type HostCommand } from '../shared/sync';
import { prepareCommand, RecoveryGuard } from '../shared/lifecycle';
import { retainWebviewFocus } from './focus';
import { nativeMenu } from './native-menu';
import { editorContextMenu } from './context-menu';
import { retainPendingInput } from './input-recovery';
import { statusMenu } from './status-menu';
import { ModeViews } from './view-modes';
import type { CoreAPI, EditorBinding, EditorSession, SessionSnapshot, SourceChange } from './core-types';
declare const acquireVsCodeApi: () => { postMessage(message: ClientMessage): void; getState(): Persisted | undefined; setState(state: Persisted): void };
declare const ParaFlowEditor: CoreAPI;
ParaFlowEditor.configureAppearance(document.body.dataset.theme ?? 'vscode');
interface Persisted { draft?: Draft; view?: ViewPosition; mode?: ParaFlowMode }
const vscode = acquireVsCodeApi(), restored = vscode.getState();
ParaFlowEditor.transfers.connect(message => vscode.postMessage(message));
let revision = 0, editText = '';
let mode: ParaFlowMode = restored?.mode ?? 'LivePreview';
let initialView = restored?.view;
let switching = false;
let lastEditing: ViewPosition | undefined;
let binding: EditorBinding | undefined;
let historyFocus: { id: string; source?: string; selection?: { anchor: number; head: number } } | undefined;
const recovery = new RecoveryGuard();
const listeners = new Set<(snapshot: SessionSnapshot) => void>();
const editor = document.querySelector<HTMLElement>('#editor')!;
// Re-evaluate marker sizes on zoom and when moving between displays.
function syncPixelSize() {
  document.documentElement.style.setProperty('--paraflow-device-pixel', (1 / devicePixelRatio) + 'px');
  matchMedia('(resolution: ' + devicePixelRatio + 'dppx)').addEventListener('change', syncPixelSize, { once: true });
}
syncPixelSize();
retainWebviewFocus(editor);
const statusPopup = statusMenu(editor, message => vscode.postMessage(message), () => { void binding?.focus().catch(report); });
document.addEventListener('pointerdown', () => { historyFocus = undefined; }, true);
const menus = nativeMenu(editor, () => editText, message => vscode.postMessage(message), report);
const conflict = document.querySelector<HTMLElement>('#conflict')!;
const reload = document.querySelector<HTMLButtonElement>('#reload')!;
function report(error: unknown) { vscode.postMessage({ type: 'error', message: String(error), stack: error instanceof Error ? error.stack : undefined }); console.error(error); }
function selectionChanged() {
  if (!binding || !sync.base || ((sync.pending || sync.dirty) && !sync.conflict)) return;
  const view = binding.viewState();
  const { anchor, head } = sync.conflict ? { anchor: 0, head: 0 } : view.selection;
  vscode.postMessage({ type: 'selection', anchor, head, version: sync.base.version, conflict: sync.conflict, view, selectedText: mode === 'ReadingView' ? binding.selectionText?.() : undefined });
  persist(view);
}
const sync = new DocumentSync(message => vscode.postMessage(message), replace => {
  if (replace) editText = sync.text;
  conflict.hidden = !sync.conflict;
  reload.disabled = !recovery.canReload(sync.text);
  if (!binding && sync.base) {
    editText = sync.text;
    mountMode(initialView);
    vscode.postMessage({ type: 'mounted' });
  } else {
    revision++;
    listeners.forEach(listener => listener(session.snapshot()));
  }
  queueMicrotask(selectionChanged);
  persist();
}, restored?.draft);
const session: EditorSession = {
  snapshot: () => ({ editorText: editText, text: editText, lineSeparator: '\n', revision, editingEnabled: !sync.conflict && mode !== 'ReadingView' }),
  subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  assertCanApply(changes) {
    if (mode === 'ReadingView') throw new Error('ReadingView is read only.');
    if (sync.conflict) throw new Error('Resolve the external document change first.');
    let end = 0;
    for (const change of changes) {
      if (change.from < end || change.to < change.from || change.to > editText.length) throw new Error('Invalid editor change range.');
      end = change.to;
    }
  },
  apply(changes: readonly SourceChange[]) {
    session.assertCanApply(changes);
    // A later keystroke owns the caret, even if the host acknowledges it before historyFinished.
    if (historyFocus?.selection) historyFocus = undefined;
    for (const change of [...changes].reverse()) editText = editText.slice(0, change.from) + change.insert + editText.slice(change.to);
    sync.edit(editText);
  },
  // VS Code owns files.autoSave and its delay. This disables only the old host scheduler.
  requestAutomaticSave: async () => 'disabled',
};
function persist(view = binding?.viewState()) { vscode.setState({ draft: sync.draft(), view, mode }); }
const testDriver = document.body.dataset.testDriver === 'true'
  ? createTestDriver(editor, () => editText, () => sync.settled(), flushInput, result => vscode.postMessage(result))
  : undefined;
let searchId = 0, completeWiki: ((items: import('../../core/preview/wikiIndex').WikiSuggestion[]) => void) | undefined;
const views = new ModeViews(editor, ParaFlowEditor, session, report,
  command => void hostCommand(command).catch(report), selectionChanged,
  (href, wiki) => vscode.postMessage({ type: 'openLink', href, wiki }),
  query => new Promise(resolve => {
    completeWiki?.([]);
    completeWiki = resolve;
    vscode.postMessage({ type: 'wikiSearch', id: ++searchId, query });
  }));
interface AppearanceMessage { theme: string; settings: Record<string, unknown> }
let latestAppearance: AppearanceMessage | undefined;
let mathJax: Promise<void> | undefined;
function receiveAppearance(message: AppearanceMessage) {
  // A later settings update can arrive before composition or MathJax has settled.
  // The immutable ZIP's CSS is sent only on first use in this panel.
  if (message.theme === 'custom' && latestAppearance?.theme === 'custom' &&
      message.settings['appearance.customTheme'] === latestAppearance.settings['appearance.customTheme'])
    message.settings['appearance.themeCSS'] ??= latestAppearance.settings['appearance.themeCSS'];
  latestAppearance = message;
  const apply = () => {
    if (message !== latestAppearance) return;
    // Composition may still be waiting for the host's edit receipt.
    if (pendingInput.composing || deferredAppearance) deferredAppearance = message;
    else applyAppearance(message);
  };
  if (message.settings['math.engine'] !== 'mathjax') return apply();
  mathJax ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.nonce = document.querySelector<HTMLScriptElement>('script[nonce]')!.nonce;
    script.src = document.body.dataset.mathjax!;
    script.onload = () => resolve();
    script.onerror = () => reject(Error('Could not load MathJax.'));
    document.head.append(script);
  });
  void mathJax.then(apply, error => {
    mathJax = undefined;
    if (message !== latestAppearance) return;
    report(error);
    apply();
  });
}
let lastAppearance = '';
function applyAppearance(message: AppearanceMessage) {
  const { ['appearance.themeCSS']: _css, ...settings } = message.settings;
  const signature = JSON.stringify([message.theme, settings]);
  if (signature === lastAppearance) return;
  ParaFlowEditor.configureAppearance(message.theme, message.settings);
  lastAppearance = signature;
}
let deferredAppearance: AppearanceMessage | undefined;
const pendingInput = retainPendingInput(editor, () => ({ source: editText, ...(binding?.viewState().selection ?? { anchor: 0, head: 0 }) }), message => vscode.postMessage(message), {
  start: () => sync.hold(),
  end: () => { void (async () => {
    await binding?.whenInputSettled();
    if (pendingInput.composing) return;
    const synced = await settleSync();
    if (deferredAppearance && !pendingInput.composing) {
      const latest = deferredAppearance;
      deferredAppearance = undefined;
      applyAppearance(latest);
    }
    if (synced && !pendingInput.composing) vscode.postMessage({ type: 'inputSettled', version: sync.base!.version });
  })().catch(report); },
});
const contextMenu = editorContextMenu(editor, () => binding, () => mode,
  () => !sync.conflict && !switching && !pendingInput.composing,
  href => vscode.postMessage({ type: 'openLink', href }), report);
async function settleSync() {
  if (!pendingInput.composing) sync.resume();
  const settled = await sync.settled();
  if (settled && sync.base) pendingInput.settled(sync.base.version);
  return settled;
}
async function hostCommand(command: HostCommand) {
  if (mode === 'ReadingView' && (command === 'undo' || command === 'redo')) return;
  const requestId = command === 'undo' || command === 'redo' ? crypto.randomUUID() : undefined;
  if (requestId) historyFocus = { id: requestId };
  await ParaFlowEditor.transfers.settled();
  await prepareCommand(() => binding?.prepareToLeave(), settleSync, () => {
    if (historyFocus && historyFocus.id === requestId && binding) {
      historyFocus.source = editText;
      historyFocus.selection = binding.viewState().selection;
    }
    vscode.postMessage({ type: 'command', command, requestId });
  });
}
async function flushInput(requestId?: string, notify = true): Promise<boolean | undefined> {
  if (!binding) return;
  await ParaFlowEditor.transfers.settled();
  await binding.prepareToLeave();
  if (testDriver) await testDriver.commit(binding);
  const settled = await settleSync();
  if (notify && (settled || requestId)) vscode.postMessage({ type: 'inputSettled', version: sync.base!.version, requestId, ...(!settled ? { error: 'Resolve the local draft conflict before saving.' } : {}) });
  persist();
  return settled;
}
document.querySelector<HTMLButtonElement>('#recover')!.onclick = () => vscode.postMessage({ type: 'recover', ...recovery.begin(sync.text) });
document.querySelector<HTMLButtonElement>('#compare')!.onclick = () => vscode.postMessage({ type: 'recover', ...recovery.begin(sync.text), compare: true });
reload.onclick = () => {
  if (!recovery.canReload(sync.text)) return;
  recovery.reset(); sync.reload();
};
document.addEventListener('click', event => {
  if (event.defaultPrevented) return;
  const anchor = (event.target as Element).closest<HTMLAnchorElement>('a[href]');
  if (anchor) { event.preventDefault(); vscode.postMessage({ type: 'openLink', href: anchor.getAttribute('href')! }); }
});
window.addEventListener('message', event => {
  const m = event.data;
  try {
    if (m.type === 'statusMenu') statusPopup.show(m);
    else if (m.type === 'contextCommand') contextMenu.invoke(m);
    else if (m.type === 'shortcutCommand' && typeof m.action === 'string') contextMenu.runShortcut(m.action);
    else if (m.type === 'pickAttachment' && mode !== 'ReadingView') ParaFlowEditor.transfers.pick();
    else if (m.type === 'attached') ParaFlowEditor.transfers.complete(m);
    else if (m.type === 'attachmentChanged') ParaFlowEditor.transfers.refresh(m.href);
    else if (m.type === 'readAttachment') {
      void readAttachmentRange(m).then(
        data => vscode.postMessage({ type: 'attachmentBytes', id: m.id, data }),
        error => vscode.postMessage({ type: 'attachmentBytes', id: m.id, error: String(error) }));
    }
    else if (m.type === 'wikiResults' && m.id === searchId) { completeWiki?.(m.items); completeWiki = undefined; }
    else if (m.type === 'appearance') receiveAppearance(m);
    else if (m.type === 'initialMode') { mode = restored?.mode && m.mode === 'LivePreview' && !m.view ? restored.mode : m.mode; initialView = m.view ?? restored?.view; }
    else if (m.type === 'switchMode') void switchMode(m.mode).catch(error =>
      vscode.postMessage({ type: 'modeRejected', requestId: m.requestId, error: String(error) }));
    else if (m.type === 'snapshot') sync.receive(m as Snapshot);
    else if (m.type === 'historyFinished' && m.requestId === historyFocus?.id) {
      const previous = historyFocus;
      historyFocus = undefined;
      if (!document.hidden && !sync.conflict && !pendingInput.composing && mode !== 'ReadingView' &&
          previous?.source !== undefined && previous.selection) {
        if (previous.source !== editText) {
          const selection = mapSelection(previous.source, editText, previous.selection, mode === 'LivePreview');
          binding?.restoreEditingSelection(selection, { before: previous.source });
        }
        void binding?.focus().catch(report);
      }
    }
    else if (m.type === 'menuResult') menus.respond(m.id, m.choice);
    else if (m.type === 'recovered' && typeof m.id === 'string') { recovery.acknowledge(m.id); reload.disabled = !recovery.canReload(sync.text); }
    else if (m.type === 'invoke' && isHostCommand(m.command)) void hostCommand(m.command).catch(report);
    else if (m.type === 'focus') void binding?.focus().catch(report);
    else if (m.type === 'navigateFragment') binding?.navigateFragment?.(m.fragment);
    else if (m.type === 'navigateSource') {
      // A range belongs to the host snapshot, never to an uncommitted draft.
      if (!binding || m.version !== sync.base?.version || sync.pending || sync.dirty || sync.conflict ||
          pendingInput.composing || switching) return;
      if (m.view) binding.restoreViewState(m.view);
      else binding.revealSourceRange(m.selection ?? m.preview);
      if (!m.preserveFocus) void binding.focus().catch(report);
    }
    else if (m.type === 'find') binding?.toggleFind();
    else if (m.type === 'flush' && !m.requestId) requestFocusFlush();
    else if (m.type === 'flush') void flushInput(m.requestId).catch(error => {
      if (m.requestId) vscode.postMessage({ type: 'inputSettled', version: sync.base?.version ?? 0, requestId: m.requestId, error: String(error) });
      else report(error);
    });
    else if (m.type === 'testEdit' && testDriver) {
      void testDriver.run(m, binding).catch(error => vscode.postMessage({ type: 'testResult', id: m.id, text: editText, error: String(error) }));
    }
  } catch (error) { report(error); }
});
// Coalesce simultaneous focus notifications. Explicit saves always get their own receipt.
let focusFlush: Promise<void> | undefined;
function requestFocusFlush() {
  focusFlush ??= flushInput().then(() => {}, report).finally(() => { focusFlush = undefined; });
}
window.addEventListener('blur', requestFocusFlush);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  for (const video of editor.querySelectorAll('video')) video.pause();
  requestFocusFlush();
});
window.addEventListener('error', event => report(event.error ?? event.message));
window.addEventListener('unhandledrejection', event => report(event.reason));
function mountMode(view?: ViewPosition) {
  binding = views.show(mode, view);
  if (!switching) vscode.postMessage({ type: 'mode', mode, view: binding.viewState() });
  return binding;
}
async function switchMode(next: ParaFlowMode) {
  if (next === mode) { vscode.postMessage({type:'mode', mode, view:binding?.viewState()}); return; }
  if (switching) throw Error('A mode change is already in progress.');
  statusPopup.close();
  switching = true;
  try {
    if (!await flushInput(undefined, false)) throw Error('请先处理当前草稿冲突，再切换模式。');
    const view = binding?.viewState();
    const wasReading = mode === 'ReadingView';
    if (!wasReading) lastEditing = view;
    mode = next;
    // Publish editability to the retained CM before focus restoration. No
    // document version change, remount, or second undo history is involved.
    listeners.forEach(listener => listener(session.snapshot()));
    const mounted = mountMode(wasReading && next !== 'ReadingView' && view && lastEditing ? { ...view, selection: lastEditing.selection } : view);
    await mounted.focus(); selectionChanged();
    vscode.postMessage({ type: 'mode', mode, view: mounted.viewState() });
  } finally { switching = false; }
}
function publishFocus() {
  const active = document.activeElement;
  const focused = !!active && editor.contains(active) && !active.closest('.paraflow-document-search, input, textarea, select, button');
  // Heading/inline commands operate on the root Markdown selection. A cell,
  // read-only view or toolbar has its own keyboard handling.
  const format = focused && mode !== 'ReadingView' && !sync.conflict &&
    active.matches('.cm-content[contenteditable=true], .paraflow-document-tail-input');
  vscode.postMessage({ type: 'contentFocus', focused, format });
}
document.addEventListener('focusin', publishFocus);
document.addEventListener('focusout', () => queueMicrotask(publishFocus));
window.addEventListener('blur', () => vscode.postMessage({ type: 'contentFocus', focused: false }));
window.addEventListener('focus', () => queueMicrotask(publishFocus));
// Preserve native keybinding resolution before CM's Ctrl+/ comment handler.
editor.addEventListener('keydown', event => {
  const target = event.target as Element;
  if (event.isComposing || event.altKey || event.shiftKey || !(event.ctrlKey || event.metaKey) || !['/', 'e'].includes(event.key.toLowerCase()) || target.closest('.paraflow-document-search, input, textarea, select, button')) return;
  // CM skips defaultPrevented keys; VS Code still forwards this trusted event.
  event.preventDefault();
}, true);
vscode.postMessage({ type: 'ready' });
