import { readSettings } from './settings';
import { Snippets } from './snippets';
import { ThemeLibrary } from './theme-library';
import { ThemeManager } from './theme-manager';
import { MathPreambles } from './math-preamble';
import { openMarkdown } from './external';
import { ExternalEditors } from './remote-external';
import { ModeStatus } from './mode-status';
import { registerEditor, SourceNavigation } from './navigation';
import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';
import { InputRecoveryFiles } from './input-recovery';
import { needsSettledSave } from '../shared/lifecycle';
import { validCheckpoint } from '../shared/input-recovery';
import { renderWebview } from '../shared/webview-html';
import { hostCommands, isHostCommand, validateEdit, type ClientMessage, type Snapshot } from '../shared/sync';
import { documentSource } from './document-source';
import { WorkspaceWiki } from './wiki';
import { isAttachmentRequest } from '../shared/attachments';
import { attach, watchAttachmentMoves } from './attachment-host';
import { posix } from 'node:path';
import { contextActions, type ContextCommand } from '../shared/context';

export const viewType = 'paraflow.editor';
// Development-host experiment only; not a user-facing search preference.
const nativeFind = process.env.PARAFLOW_NATIVE_FIND_TEST === '1';
export function activate(context: vscode.ExtensionContext) {
  const provider = new ParaFlowProvider(context);
  context.subscriptions.push(registerEditor(context, viewType, provider, (document, panel) => {
    const state = provider.modes.panels.get(panel)!;
    state.navigation = new SourceNavigation(document, panel.webview, state);
    return state.navigation;
  }, {
    supportsMultipleEditorsPerDocument: true, webviewOptions: { retainContextWhenHidden: true, enableFindWidget: nativeFind },
  }));
  return { viewType, editorStatus: () => [...provider.status.values()], modeStatus: () => provider.modes.inspect(), ...(context.extensionMode === vscode.ExtensionMode.Test ? {
    testSnippets: provider.snippets,
    testTheme: async (source: vscode.Uri, out: vscode.Uri) => {
      const library = new ThemeLibrary(context);
      const item = await library.install(source);
      const installed = library.list.filter(t => t.id === item.id || t.id.startsWith(item.id + ':'));
      await library.export(installed.at(-1)!, out);
      return installed.map(t => t.id);
    },
    testExternal: async (copy: boolean, destination?: vscode.Uri) => {
      const opened: string[] = [];
      await provider.openDocument(copy, async uri => { opened.push(uri.toString()); return true; }, async () => destination);
      return opened;
    },
    testEdit: (uri: string, insert?: string, panelIndex = 0, deferUntilFlush: boolean | number = false) => provider.testEdit(uri, insert, panelIndex, deferUntilFlush),
    testSourceLayout: (uri: string, position?: number, sourceWidth?: number) => provider.testEdit(uri, undefined, 0, false, undefined, false, { sourceLayout: true, position, sourceWidth }),
    testDocument: (uri: string, action?: { position?: number; sourceWidth?: number; key?: string; ctrl?: boolean; input?: string; tail?: boolean; selectionEnd?: number; shift?: boolean; tableEdge?: number; tableDrag?: boolean | 'row' | 'column'; statusMenu?: { action: string; item?: string } }) => provider.testEdit(uri, undefined, 0, false, undefined, false, { documentLayout: true, ...action }),
    testCompare: (uri: string) => provider.testEdit(uri, undefined, 0, false, undefined, true),
    testInput: (uri: string, phase: string, text: string) => provider.testEdit(uri, undefined, 0, false, { phase, text }),
    testInputFiles: (uri: string) => new InputRecoveryFiles(context.storageUri ?? context.globalStorageUri, vscode.Uri.parse(uri)).list(),
    testWiki: (uri: string, query: string) => provider.wiki.search(vscode.Uri.parse(uri), query),
  } : {}) };
}

class ParaFlowProvider implements vscode.CustomTextEditorProvider {
  readonly status = new Map<vscode.WebviewPanel, { uri: string; ready: boolean; mounted: boolean; errors: string[]; pendingFragment: string }>();
  readonly modes: ModeStatus;
  private readonly external: ExternalEditors;
  readonly wiki = new WorkspaceWiki();
  private readonly preambles: MathPreambles;
  private readonly themes: ThemeManager;
  readonly snippets: Snippets;
  private readonly library: ThemeLibrary;
  private readonly appliedTheme = new WeakMap<vscode.WebviewPanel, string>();
  private readonly appearance = new WeakMap<vscode.WebviewPanel, object>();
  private queues = new Map<string, Promise<void>>();
  private origins = new Map<string, { id: string; panel: vscode.WebviewPanel; expected: string }>();
  private positions = new Map<vscode.WebviewPanel, { text: string; tooltip: string }>();
  private statusBar = vscode.window.createStatusBarItem('paraflow.position', vscode.StatusBarAlignment.Right, 100);
  private testWaiters = new Map<string, { resolve: (text: string) => void; reject: (error: Error) => void }>();
  private flushWaiters = new Map<string, { panel: vscode.WebviewPanel; finish(error?: string): void }>();
  private lateSaves = new Map<vscode.WebviewPanel, { requestId: string; document: vscode.TextDocument }>();
  async openDocument(copy: boolean, open?: typeof vscode.env.openExternal, choose?: typeof vscode.window.showSaveDialog) {
    const active = this.modes.active();
    if (!active) return;
    const {document, panel} = active;
    if (vscode.env.remoteName && this.context.extension.extensionKind !== vscode.ExtensionKind.UI)
      throw Error('ParaFlow requires a desktop UI extension host for local files.');
    await openMarkdown(document, copy, async () => {
      const views = [...this.modes.panels].filter(([,s]) => s.document === document && s.mounted);
      if (!views.some(([p]) => p === panel)) throw Error('Editor not ready.');
      await Promise.all(views.map(([p]) => this.flushPanel(p)));
      await this.queues.get(document.uri.toString());
      if (!this.status.has(panel)) throw Error('Editor closed.');
    }, open, choose, this.external);
  }
  private async flushPanel(panel: vscode.WebviewPanel, manualSave?: vscode.TextDocument): Promise<void> {
    // A newer save supersedes any previous uncompleted manual save for this view.
    if (manualSave) this.lateSaves.delete(panel);
    const requestId = randomBytes(8).toString('hex');
    return new Promise<void>((resolve, reject) => {
      // VS Code shares a 1.5s save-participant budget. Release our request before
      // that deadline; unresolved native composition is never declared committed.
      const timer = setTimeout(() => {
        if (manualSave) this.lateSaves.set(panel, { requestId, document: manualSave });
        finish(manualSave ? '输入仍未完成；输入结束后将补完本次保存。' : '输入仍未完成，请完成输入后再次保存。');
      }, 1200);
      const finish = (error?: string) => {
        clearTimeout(timer); this.flushWaiters.delete(requestId);
        if (error) reject(Error(error)); else resolve();
      };
      this.flushWaiters.set(requestId, { panel, finish });
      void panel.webview.postMessage({ type: 'flush', requestId }).then(sent => {
        if (!sent) finish('编辑视图已关闭，无法收尾输入。');
      }, error => finish(String(error)));
    });
  }
  async testEdit(uri: string, insert?: string, panelIndex = 0, deferUntilFlush: boolean | number = false, composition?: { phase: string; text: string }, compare = false, ui?: { sourceLayout?: boolean; sourceWidth?: number; position?: number; documentLayout?: boolean; key?: string; ctrl?: boolean; input?: string; tail?: boolean; selectionEnd?: number; shift?: boolean; tableEdge?: number; tableDrag?: boolean | 'row' | 'column'; statusMenu?: { action: string; item?: string } }): Promise<string> {
    if (this.context.extensionMode !== vscode.ExtensionMode.Test) throw Error('Test mode required');
    const panel = [...this.status].filter(([, state]) => state.uri === uri)[panelIndex]?.[0];
    if (!panel) throw Error('No LP panel');
    if (!ui) panel.reveal(panel.viewColumn);
    const id = randomBytes(8).toString('hex');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.testWaiters.delete(id); reject(Error('LP test response timeout')); }, 5000);
      this.testWaiters.set(id, { resolve: text => { clearTimeout(timer); resolve(text); }, reject: error => { clearTimeout(timer); reject(error); } });
      void panel.webview.postMessage({ type: 'testEdit', id, insert, deferUntilFlush, composition, compare, ui });
    });
  }
  constructor(private context: vscode.ExtensionContext) {
    this.external = new ExternalEditors(context.globalStorageUri, {
      visible: note => [...this.status].find(([panel, state]) => panel.visible && state.mounted && state.uri === note.toString())?.[0],
      changed: (note, href) => {
        for (const [panel, state] of this.status) {
          if (state.uri === note.toString()) void panel.webview.postMessage({ type: 'attachmentChanged', href });
        }
      },
    });
    context.subscriptions.push(this.external);
    this.modes = new ModeStatus(context, () => this.refreshStatus());
    this.library = new ThemeLibrary(context);
    this.snippets = new Snippets(context, folder => {
      this.refreshFolder(folder);
      this.themes.refresh();
    });
    this.themes = new ThemeManager(() => this.modes.active()?.document, this.library, this.snippets);
    context.subscriptions.push(
      watchAttachmentMoves(),
      vscode.commands.registerCommand('paraflow.insertAttachment', () => this.modes.active()?.panel.webview.postMessage({ type: 'pickAttachment' })),
      vscode.commands.registerCommand('paraflow.chooseTheme', () => this.themes.open()),
      vscode.commands.registerCommand('paraflow.chooseColorScheme', () => this.themes.open()),
      vscode.window.onDidChangeActiveColorTheme(() => {
        for (const [panel, { document }] of this.modes.panels) this.sendSettings(panel, document);
        this.themes.refresh();
      }),
      vscode.workspace.onDidChangeConfiguration(event => {
        if (event.affectsConfiguration('paraflow.theme') || event.affectsConfiguration('paraflow.appearance')) this.themes.refresh();
      }),
    );
    this.preambles = new MathPreambles(vscode, folder => this.refreshFolder(folder));
    this.preambles.register(context, () => this.modes.active()?.document.uri);
    this.statusBar.name = 'ParaFlow 选区';
    context.subscriptions.push(this.statusBar, this.wiki);
    context.subscriptions.push(vscode.commands.registerCommand('paraflow.recoverInput', async () => {
      const entry = [...this.status].find(([panel]) => panel.active);
      if (entry) await new InputRecoveryFiles(context.storageUri ?? context.globalStorageUri, vscode.Uri.parse(entry[1].uri)).show();
    }));
    context.subscriptions.push(vscode.workspace.onWillSaveTextDocument(event => {
      const panels = [...this.status].filter(([, state]) => state.mounted && state.uri === event.document.uri.toString()).map(([panel]) => panel);
      if (!panels.length) return;
      event.waitUntil(Promise.all(panels.map(panel => this.flushPanel(panel, event.reason === vscode.TextDocumentSaveReason.Manual ? event.document : undefined))).catch(error => {
        void vscode.window.showErrorMessage(`ParaFlow：${String(error)} 已同步到 VS Code 的内容仍由原生保存处理。`);
      }));
    }));
    context.subscriptions.push(vscode.window.onDidChangeWindowState(event => {
      if (!event.focused) for (const [panel, state] of this.status) {
        if (state.mounted) void panel.webview.postMessage({ type: 'flush' });
      }
    }));
    context.subscriptions.push(vscode.commands.registerCommand('paraflow.openSettings', () =>
      vscode.commands.executeCommand('workbench.action.openSettings', '@ext:flovst.paraflow')));
    for (const name of ['openExternal','exportCopy']) {
      context.subscriptions.push(vscode.commands.registerCommand('paraflow.' + name, () =>
        this.openDocument(name === 'exportCopy').catch(error => vscode.window.showErrorMessage('ParaFlow · ' + error.message))));
    }
    for (const action of contextActions) {
      context.subscriptions.push(vscode.commands.registerCommand('paraflow.context.' + action, async menu => {
        const panel = this.modes.active()?.panel;
        if (!panel) return;
        if (typeof menu?.pfMenuId !== 'string') {
          await panel.webview.postMessage({ type: 'shortcutCommand', action });
          return;
        }
        const document = this.modes.panels.get(panel)!.document;
        const version = document.version;
        const argument = action === 'change-callout' ? await vscode.window.showQuickPick(
          ['note', 'tip', 'info', 'warning', 'important', 'caution', 'question', 'example', 'quote', 'danger', 'success', 'abstract', 'bug', 'failure', 'todo'],
          { placeHolder: vscode.env.language.startsWith('zh') ? '选择 Callout 类型' : 'Select a callout type' }) : undefined;
        if (!panel.active || document.isClosed || version !== document.version) return;
        await panel.webview.postMessage({ type: 'contextCommand', id: menu.pfMenuId, action, argument } satisfies ContextCommand);
      }));
    }
    for (const command of [...hostCommands, 'find']) {
      context.subscriptions.push(vscode.commands.registerCommand(`paraflow.${command}`, async () => {
        const panel = [...this.status.keys()].find(panel => panel.active);
        if (!panel) return;
        if (command === 'find' && nativeFind) {
          await vscode.commands.executeCommand('editor.action.webvieweditor.showFind');
        } else await panel.webview.postMessage(command === 'find' ? { type: 'find' } : { type: 'invoke', command });
      }));
    }
  }
  private refreshFolder(folder?: string) {
    for (const [panel, { document }] of this.modes.panels) {
      if (!folder || vscode.workspace.getWorkspaceFolder(document.uri)?.uri.toString() === folder)
        void this.sendSettings(panel, document);
    }
  }
  private async sendSettings(panel: vscode.WebviewPanel, document: vscode.TextDocument) {
    const message = readSettings(this.context.extension, document);
    message.settings['math.preamble'] = message.settings['math.documentMacros'] === false ? '' : this.preambles.source(document.uri);
    message.settings['appearance.snippets'] = this.snippets.list(document.uri)?.map(f => f.css).filter(Boolean).join('\n') ?? '';
    this.appearance.set(panel, message);
    if (message.theme === 'custom') {
      const item = this.library.find(message.settings['appearance.customTheme']);
      if (item) {
        try {
          if (this.appliedTheme.get(panel) !== item.id) message.settings['appearance.themeCSS'] = await this.library.css(item);
          message.settings['appearance.themeScheme'] = item.scheme;
        } catch (error) { void vscode.window.showWarningMessage('ParaFlow · ' + String(error)); }
      }
      if (!message.settings['appearance.themeScheme']) message.theme = 'vscode';
    }
    if (this.appearance.get(panel) !== message || !this.status.has(panel)) return;
    const id = message.theme === 'custom' ? String(message.settings['appearance.customTheme']) : undefined;
    if (this.appliedTheme.get(panel) !== id) this.appliedTheme.delete(panel);
    const delivered = await panel.webview.postMessage(message);
    if (id && delivered && this.appearance.get(panel) === message) this.appliedTheme.set(panel, id);
  }
  private refreshStatus() {
    const panel = [...this.status.keys()].find(panel => panel.active);
    const position = panel && this.positions.get(panel);
    if (!position || !panel || this.modes.panels.get(panel)?.mode === 'ReadingView') { this.statusBar.hide(); return; }
    this.statusBar.text = position.text;
    this.statusBar.tooltip = position.tooltip;
    this.statusBar.show();
  }
  private async completeFocusSave(document: vscode.TextDocument, version: number, editAfterBlur?: number) {
    await this.queues.get(document.uri.toString());
    if (!needsSettledSave(document, version, editAfterBlur)) return;
    const files = vscode.workspace.getConfiguration('files', document);
    const mode = files.get<string>('autoSave');
    const focused = vscode.window.state.focused;
    const active = vscode.window.activeTextEditor?.document === document || [...this.status].some(([panel, state]) => panel.active && state.uri === document.uri.toString());
    if (!(mode === 'onFocusChange' && (!focused || !active) || mode === 'onWindowChange' && !focused)) return;
    if (files.get<boolean>('autoSaveWorkspaceFilesOnly') && !vscode.workspace.getWorkspaceFolder(document.uri)) return;
    if (files.get<boolean>('autoSaveWhenNoErrors') && vscode.languages.getDiagnostics(document.uri).some(d => d.severity === vscode.DiagnosticSeverity.Error)) return;
    // IME commits can arrive after VS Code handled the focus event. Finish only
    // that configured focus save, through TextDocument; no extra save scheduler.
    await document.save();
  }
  async resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel) {
    const key = document.uri.toString(), webview = panel.webview;
    const recoveryFiles = new InputRecoveryFiles(this.context.storageUri ?? this.context.globalStorageUri, document.uri);
    const inputRecovery = recoveryFiles.session();
    const alreadyOpen = [...this.status.values()].some(value => value.uri === key);
    if (!alreadyOpen) void recoveryFiles.list().then(async files => {
      if (files.length && await vscode.window.showWarningMessage('ParaFlow：此文件有上次未完成输入的恢复副本。', '查看恢复副本') === '查看恢复副本') await recoveryFiles.show();
    }).catch(error => void vscode.window.showErrorMessage(`ParaFlow 输入恢复检查失败：${String(error)}`));
    let recoveryFailed = false;
    const recoveryError = (error: unknown) => {
      if (!recoveryFailed) void vscode.window.showErrorMessage(`ParaFlow 未完成输入副本保存失败，请先完成输入并保存：${String(error)}`);
      recoveryFailed = true;
    };
    const state = { uri: key, ready: false, mounted: false, errors: [] as string[], pendingFragment: document.uri.fragment };
    this.status.set(panel, state);
    const modeState = this.modes.register(panel, document);
    const viewListener = panel.onDidChangeViewState(() => {
      this.modes.refresh();
      if (!panel.active) void webview.postMessage({ type: 'flush' });
    });
    // A heading belongs to the opened note. Keeping it on the directory
    // would put the trailing slash inside the fragment and drop one folder.
    const directory = vscode.Uri.joinPath(document.uri, '..').with({ query: '', fragment: '' });
    webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'dist'), directory, ...vscode.workspace.workspaceFolders?.map(folder => folder.uri) ?? []] };
    const resourceBase = webview.asWebviewUri(directory).toString().replace(/\/?$/, '/');
    const snapshot = (extra: Partial<Snapshot> = {}): Snapshot => ({ text: documentSource(document).text, version: document.version, eol: document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n', ...extra });
    const publish = (extra: Partial<Snapshot> = {}) => webview.postMessage({ type: 'snapshot', ...snapshot(extra) });
    let editAfterBlur: number | undefined;
    const listener = vscode.workspace.onDidChangeTextDocument(event => {
      if (event.document.uri.toString() !== key || !event.contentChanges.length) return;
      const origin = this.origins.get(key);
      const own = origin?.panel === panel && documentSource(document).text === origin.expected;
      editAfterBlur = own && (!panel.active || !vscode.window.state.focused) ? document.version : undefined;
      void publish(own ? { ack: origin.id } : {});
    });
    let navigation = 0;
    const messages = webview.onDidReceiveMessage((message: unknown) => {
      if (!message || typeof message !== 'object') return;
      const m = message as ClientMessage;
      if (m.type === 'inputCheckpoint' && validCheckpoint(m.checkpoint)) {
        void inputRecovery.save(m.checkpoint).catch(recoveryError);
        return;
      }
      if (m.type === 'inputCommitted') {
        if (m.version === document.version && Array.isArray(m.ids) && m.ids.every(id => typeof id === 'string')) void inputRecovery.committed(m.ids).catch(recoveryError);
        return;
      }
      if (m.type === 'testResult' && this.context.extensionMode === vscode.ExtensionMode.Test) {
        const waiter = this.testWaiters.get(m.id); this.testWaiters.delete(m.id);
        if (m.error) waiter?.reject(Error(m.error)); else waiter?.resolve(m.text);
        return;
      }
      if (m.type === 'ready') { state.ready = true; this.appliedTheme.delete(panel); this.sendSettings(panel, document); void webview.postMessage({ type: 'initialMode', mode: modeState.mode, view: modeState.view }); void publish(); return; }
      if (m.type === 'statusMenuAction') { void this.modes.acceptMenu(panel, m).catch(error => vscode.window.showErrorMessage(String(error))); return; }
      if (m.type === 'contentFocus') { this.modes.setFocus(panel, m.focused === true, m.format === true); return; }
      if (m.type === 'modeRejected') {
        this.modes.rejectSwitch(panel, m.requestId, m.error);
        return;
      }
      if (m.type === 'mode') {
        if (m.mode === 'SourceMode' || m.mode === 'LivePreview' || m.mode === 'ReadingView') this.modes.update(panel, { mode: m.mode, view: m.view, selectedText: undefined });
        return;
      }
      if (m.type === 'mounted') {
        state.mounted = true;
        this.modes.update(panel, { mounted: true });
        if (!modeState.navigation?.mounted() && panel.active) void webview.postMessage({ type: 'focus' });
        if (state.pendingFragment) {
          void webview.postMessage({ type: 'navigateFragment', fragment: state.pendingFragment });
          state.pendingFragment = '';
        }
        return;
      }
      if (m.type === 'menu' && typeof m.id === 'string' && Array.isArray(m.items) && m.items.length <= 500) {
        if (modeState.mode === 'ReadingView' || !panel.active || !m.items.every(item => item && typeof item.id === 'string' && typeof item.label === 'string')) return;
        void (async () => {
          const version = document.version;
          const selected = await vscode.window.showQuickPick(m.items.map(item => ({
            label: item.label, description: typeof item.description === 'string' ? item.description : undefined, id: item.id,
          })), { title: 'ParaFlow · 编辑操作', placeHolder: '搜索并选择操作', matchOnDescription: true });
          if (!this.status.has(panel) || !panel.active) return;
          panel.reveal(panel.viewColumn, false);
          await webview.postMessage({ type: 'menuResult', id: m.id, choice: document.version === version ? selected?.id : undefined });
        })().catch(error => void vscode.window.showErrorMessage(`ParaFlow: ${String(error)}`));
        return;
      }
      if (m.type === 'inputSettled') {
        if (m.requestId) {
          const waiter = this.flushWaiters.get(m.requestId);
          if (waiter?.panel === panel) waiter.finish(m.error || (m.version !== document.version ? '保存前文档发生变化，请重试。' : undefined));
          const late = this.lateSaves.get(panel);
          if (late?.requestId === m.requestId) {
            this.lateSaves.delete(panel);
            if (!m.error && late.document === document && needsSettledSave(document, m.version, editAfterBlur)) {
              // This is completion of an explicit save, including Save All, even
              // when autoSave is off. Never infer completion from a timeout.
              void document.save().then(saved => {
                if (!saved) void vscode.window.showErrorMessage('ParaFlow：未能补完保存，请再次保存。');
              }, error => void vscode.window.showErrorMessage(`ParaFlow：补完保存失败：${String(error)}`));
            }
          }
          return;
        }
        if (Number.isSafeInteger(m.version)) {
          void this.completeFocusSave(document, m.version, editAfterBlur)
            .catch(error => void vscode.window.showErrorMessage(`ParaFlow: ${String(error)}`));
          if (editAfterBlur === m.version) editAfterBlur = undefined;
        }
        return;
      }
      if (m.type === 'selection') {
        if (!Number.isSafeInteger(m.anchor) || !Number.isSafeInteger(m.head) || m.anchor < 0 || m.head < 0 || m.version !== document.version) return;
        const source = documentSource(document), { text } = source;
        if (m.anchor > text.length || m.head > text.length) return;
        const position = source.positionAt(m.head);
        const selected = Array.from(text.slice(Math.min(m.anchor, m.head), Math.max(m.anchor, m.head))).length;
        this.positions.set(panel, { text: m.conflict ? '$(warning) 草稿待恢复' : `${vscode.env.language.startsWith('zh') ? '行' : 'Ln'} ${position.line + 1}, ${vscode.env.language.startsWith('zh') ? '列' : 'Col'} ${position.character + 1}${selected ? ` (${selected} ${vscode.env.language.startsWith('zh') ? '已选' : 'selected'})` : ''}`, tooltip: `${document.uri.fsPath}\n行列按源码 UTF-16 位置；选区按 Unicode 码点计数` });
        const view = m.view ?? { selection: { anchor: m.anchor, head: m.head } };
        modeState.navigation?.update(m.conflict ? undefined : view);
        this.modes.update(panel, { view, selectedText: m.selectedText }); return;
      }
      if (m.type === 'edit') {
        if (modeState.mode === 'ReadingView') { void publish({ rejected: m.id, error: 'ReadingView is read only.' }); return; }
        if (!validateEdit(m)) { void publish({ error: 'Invalid edit request.' }); return; }
        const run = async () => {
          const source = documentSource(document), { text } = source;
          if (document.isClosed || m.baseVersion !== document.version || m.to > text.length) { await publish({ rejected: m.id, error: 'The document changed before this edit could be applied.' }); return; }
          const start = source.positionAt(m.from), end = source.positionAt(m.to);
          const edit = new vscode.WorkspaceEdit();
          const expected = text.slice(0, m.from) + m.insert + text.slice(m.to);
          edit.replace(document.uri, new vscode.Range(start.line, start.character, end.line, end.character), m.insert.replace(/\n/g, snapshot().eol));
          this.origins.set(key, { id: m.id, panel, expected });
          try {
            const applied = await vscode.workspace.applyEdit(edit);
            if (!applied || documentSource(document).text !== expected) await publish({ rejected: m.id, error: 'VS Code could not apply this edit to the expected document.' });
            else await publish({ ack: m.id });
          } finally { this.origins.delete(key); }
        };
        const task = (this.queues.get(key) ?? Promise.resolve()).then(run).catch(async error => { await publish({ rejected: m.id, error: String(error) }); });
        this.queues.set(key, task);
        void task.finally(() => { if (this.queues.get(key) === task) this.queues.delete(key); });
      } else if (m.type === 'command' && isHostCommand(m.command)) {
        void (async () => {
          await this.queues.get(key);
          if (m.command === 'save') await document.save();
          else if (m.command === 'sourceBeside') {
            // Internal SourceMode retains this panel; native source is an explicit separate action.
            panel.reveal(panel.viewColumn);
            await vscode.commands.executeCommand('vscode.openWith', document.uri, 'default', vscode.ViewColumn.Beside);
          } else {
            if (!panel.active) throw new Error('请先激活要撤销或重做的 ParaFlow 标签。');
            await vscode.commands.executeCommand(m.command);
            // Native history can return focus to the outer workbench while a
            // table projection replaces its cell DOM. Restore this active view
            // only after its final document snapshot has been posted.
            await publish();
            if (panel.active && vscode.window.state.focused && typeof m.requestId === 'string') {
              panel.reveal(panel.viewColumn, false);
              await webview.postMessage({ type: 'historyFinished', requestId: m.requestId });
            }
          }
        })().catch(error => void vscode.window.showErrorMessage(`ParaFlow: ${String(error)}`));
      } else if (m.type === 'recover' && typeof m.text === 'string' && typeof m.id === 'string') {
        void (async () => {
          const root = this.context.storageUri ?? this.context.globalStorageUri;
          const directory = vscode.Uri.joinPath(root, 'recovered-drafts');
          await vscode.workspace.fs.createDirectory(directory);
          // Older hosts can resolve a diff with two .md paths to the custom
          // editor. A text draft keeps the comparison in the native diff.
          const suffix = m.compare ? '.md.txt' : '.md';
          const uri = vscode.Uri.joinPath(directory, `draft-${Date.now()}-${randomBytes(4).toString('hex')}${suffix}`);
          await vscode.workspace.fs.writeFile(uri, Buffer.from(m.text, 'utf8'));
          if (m.compare) await vscode.commands.executeCommand('vscode.diff', document.uri, uri,
            vscode.env.language.startsWith('zh') ? 'ParaFlow · 当前文件 ↔ 保全草稿' : 'ParaFlow · Current file ↔ Preserved draft',
            { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true });
          else await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri), { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true });
          await webview.postMessage({ type: 'recovered', id: m.id });
        })().catch(error => void vscode.window.showErrorMessage(`ParaFlow 草稿恢复失败：${String(error)}`));
      } else if (m.type === 'attachmentWarning' && typeof m.message === 'string') {
        void vscode.window.showWarningMessage('ParaFlow · ' + m.message);
      } else if (m.type === 'attach' && isAttachmentRequest(m)) {
        void (async () => {
          if (!vscode.workspace.isTrusted || document.isUntitled || !['file', 'vscode-remote'].includes(document.uri.scheme) ||
              document.isClosed || modeState.mode === 'ReadingView') {
            throw new Error(vscode.env.language.startsWith('zh')
              ? '请在受信任的工作区中打开已保存的笔记。'
              : 'Open a saved note in a trusted workspace.');
          }
          if (m.pick) {
            const chosen = await vscode.window.showOpenDialog({ canSelectMany: true, canSelectFolders: false });
            if (!chosen || document.isClosed) return { markdown: '', errors: [] };
            const files = [];
            for (const file of chosen) files.push({ name: posix.basename(file.path), type: '',
              data: new Uint8Array(await vscode.workspace.fs.readFile(file)).buffer });
            return attach(document.uri, files, false);
          }
          return attach(document.uri, m.files, m.paste);
        })().catch(error => ({ markdown: '', errors: [String(error)] })).then(result => {
          if (this.status.has(panel)) void webview.postMessage({ type: 'attached', id: m.id, ...result });
        });
      } else if (m.type === 'wikiSearch' && typeof m.query === 'string' && Number.isSafeInteger(m.id)) {
        void this.wiki.search(document.uri, m.query).catch(error => {
          console.warn('ParaFlow Wiki', error);
          return [];
        }).then(items => { if (this.status.has(panel)) void webview.postMessage({ type: 'wikiResults', id: m.id, items }); });
      } else if (m.type === 'openLink' && typeof m.href === 'string') {
        const token = ++navigation;
        const current = () => navigation === token && panel.active && this.status.has(panel);
        const operation = m.wiki
          ? this.wiki.choose(document.uri, m.href, current).then(match => match && this.openResource(match.uri, match.anchor))
          : this.openLink(document.uri, m.href);
        void operation.catch(error => vscode.window.showErrorMessage('ParaFlow · ' + String(error)));
      } else if (m.type === 'error' && typeof m.message === 'string') {
        state.errors.push(m.message);
        console.error('ParaFlow Webview:', m.message, typeof m.stack === 'string' ? m.stack : '');
        void vscode.window.showErrorMessage(`ParaFlow: ${m.message}`);
      }
    });
    const appearance = vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration('paraflow', document) || event.affectsConfiguration('editor.tabSize', document))
        this.sendSettings(panel, document);
    });
    panel.onDidDispose(() => {
      appearance.dispose();
      this.lateSaves.delete(panel);
      for (const waiter of this.flushWaiters.values()) if (waiter.panel === panel) waiter.finish('编辑视图在输入收尾期间关闭。');
      listener.dispose(); messages.dispose(); viewListener.dispose(); this.positions.delete(panel); this.status.delete(panel); this.modes.remove(panel);
    });
    const nonce = randomBytes(16).toString('hex');
    const asset = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'dist', name)).toString();
    const rootPath = vscode.workspace.getWorkspaceFolder(document.uri)?.uri.path ?? directory.path;
    const notePath = document.uri.path.slice(rootPath.replace(/\/$/, '').length + 1);
    webview.html = renderWebview(asset, nonce, webview.cspSource, resourceBase, nativeFind, this.context.extensionMode === vscode.ExtensionMode.Test, notePath, vscode.env.language, vscode.workspace.getConfiguration('paraflow', document).get('theme', 'vscode'));
  }
  private async openLink(base: vscode.Uri, href: string) {
    if (/^(https?:|mailto:)/i.test(href)) { await vscode.env.openExternal(vscode.Uri.parse(href)); return; }
    if (/^[a-z][a-z\d+.-]*:/i.test(href)) throw new Error('This link scheme is not supported.');
    const [relative, fragment] = href.split('#', 2);
    const uri = relative ? vscode.Uri.joinPath(base, '..', decodeURIComponent(relative)) : base;
    await this.openResource(uri, decodeURIComponent(fragment ?? ''));
  }
  private async openResource(uri: vscode.Uri, anchor: string) {
    // A fragment identifies a position, not a second copy of an open document.
    const key = uri.with({ fragment: '' }).toString();
    for (const [panel, { document }] of this.modes.panels) {
      if (document.uri.with({ fragment: '' }).toString() !== key) continue;
      panel.reveal(panel.viewColumn, false);
      const state = this.status.get(panel)!;
      if (!state.mounted) state.pendingFragment = anchor;
      else if (anchor) await panel.webview.postMessage({ type: 'navigateFragment', fragment: anchor });
      return;
    }
    await vscode.commands.executeCommand('vscode.open', uri.with({ fragment: anchor }));
  }
}
