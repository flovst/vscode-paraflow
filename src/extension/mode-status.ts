import * as vscode from 'vscode';
import { modes, toggleMode, type ParaFlowMode, type ViewPosition } from '../shared/modes';
import { StatisticsCache, StatisticsRefresh } from '../shared/statistics';
import type { StatusMenu, StatusMenuAction } from '../shared/status-menu';
import { documentSource } from './document-source';
interface PanelState { document: vscode.TextDocument; mode: ParaFlowMode; contentFocus: boolean; mounted: boolean; view?: ViewPosition; selectedText?: string }
const zh = () => vscode.env.language.toLowerCase().startsWith('zh');
const label = (cn: string, en: string) => zh() ? cn : en;

function amount(total: number, selected?: number) {
  return selected === undefined ? String(total) : selected + ' / ' + total;
}

export class ModeStatus {
  readonly panels = new Map<vscode.WebviewPanel, PanelState>();
  private menuSerial = 0;
  private pendingMenus = new Map<vscode.WebviewPanel, StatusMenu>();
  private cache = new StatisticsCache();
  private counts = new StatisticsRefresh<vscode.WebviewPanel>(() => this.refreshCounts());
  private modeBar = vscode.window.createStatusBarItem('paraflow.mode', vscode.StatusBarAlignment.Right, -100);
  private countBar = vscode.window.createStatusBarItem('paraflow.statistics', vscode.StatusBarAlignment.Right, -101);
  private operation: Promise<unknown> = Promise.resolve();
  private updates = new vscode.EventEmitter<void>();
  private switchSerial = 0;
  private transition?: { panel: vscode.WebviewPanel; id: number; error?: string };
  private lastContext = '';
  constructor(private context: vscode.ExtensionContext, private changed: () => void) {
    this.modeBar.name = 'ParaFlow Mode'; this.modeBar.command = 'paraflow.chooseMode';
    this.countBar.name = label('ParaFlow 文档统计', 'ParaFlow Document Statistics'); this.countBar.command = 'paraflow.chooseStatistic';
    context.subscriptions.push(this.modeBar, this.countBar, this.updates, { dispose: () => this.counts.cancel() },
      vscode.window.tabGroups.onDidChangeTabs(() => this.refresh()),
      vscode.window.tabGroups.onDidChangeTabGroups(() => this.refresh()),
      vscode.window.onDidChangeActiveTextEditor(() => this.refresh()),
      vscode.workspace.onDidChangeConfiguration(e => {
        if (e.affectsConfiguration('paraflow.statistics')) this.counts.cancel();
        if (e.affectsConfiguration('paraflow')) this.refresh();
      }),
      vscode.workspace.onDidChangeTextDocument(e => {
        if (!e.contentChanges.length) return;
        const active = this.active();
        if (active?.document === e.document && vscode.workspace.getConfiguration('paraflow', e.document).get('statistics.enabled', true))
          this.counts.defer(active.panel);
      }),
      vscode.workspace.onDidCloseTextDocument(d => this.cache.delete(d.uri.toString())));
    for (const mode of modes) this.command('paraflow.' + ({ LivePreview: 'live', ReadingView: 'reading', SourceMode: 'source' }[mode]), () => this.switch(mode));
    this.command('paraflow.toggleSource', () => { const a = this.active(); return a && this.switch(toggleMode(a.mode, 'source')); });
    this.command('paraflow.toggleReading', () => { const a = this.active(); return a && this.switch(toggleMode(a.mode, 'reading')); });
    this.command('paraflow.chooseMode', () => this.openMenu('mode'));
    this.command('paraflow.chooseTheme', async () => {
      const active = this.active(); if (!active) return;
      const config = vscode.workspace.getConfiguration('paraflow', active.document);
      const current = config.get('theme', 'vscode');
      const names = ['VS Code', 'GitHub', 'Newsprint', 'Night', 'Pixyll', 'Whitey'];
      const picked = await vscode.window.showQuickPick(['vscode', 'github', 'newsprint', 'night', 'pixyll', 'whitey'].map((value, i) => ({ value, label: names[i], description: current === value ? label('当前主题', 'Current theme') : '' })), { title: label('ParaFlow 正文主题', 'ParaFlow Content Theme') });
      if (picked) {
        const scope = config.inspect('theme');
        const target = scope?.workspaceFolderValue !== undefined && vscode.workspace.workspaceFile
          ? vscode.ConfigurationTarget.WorkspaceFolder : scope?.workspaceValue !== undefined
          ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
        await config.update('theme', picked.value, target);
      }
    });
    this.command('paraflow.chooseStatistic', () => this.openMenu('statistics'));
  }

  private async openMenu(kind: StatusMenu['kind']) {
    const active = this.active(); if (!active) return;
    const panel = active.panel;
    await this.until(panel, () => !!this.panels.get(panel)?.mounted);
    if (this.active()?.panel !== panel) return;
    const menu: StatusMenu = { type: 'statusMenu', kind, id: String(++this.menuSerial),
      title: kind === 'mode' ? label('显示模式', 'Display Mode') : label('文档统计', 'Word Count'),
      items: kind === 'mode' ? modes.map(mode => ({ id: mode, label: mode, checked: mode === active.mode,
        detail: mode === toggleMode(active.mode, 'source') ? 'Ctrl+/' : mode === toggleMode(active.mode, 'reading') ? 'Ctrl+E' : label('当前', 'Current') })) : this.statisticItems(this.panels.get(panel)!) };
    this.pendingMenus.set(panel, menu);
    // This panel is already active. Revealing it again can blur the Webview
    // after the menu has focused its checked item, dismissing it immediately.
    if (!await panel.webview.postMessage(menu)) this.pendingMenus.delete(panel);
  }
  private statisticsFor(state: PanelState) {
    const { document, view, mode, selectedText } = state;
    const entry = this.cache.get(document.uri.toString(), document.version, () => documentSource(document).text);
    const range = view?.selection;
    const text = mode === 'ReadingView' ? selectedText
      : range && entry.source.slice(Math.min(range.anchor, range.head), Math.max(range.anchor, range.head));
    return { stats: entry.value, selected: this.cache.selection(entry, text) };
  }
  private statisticItems(state: PanelState): StatusMenu['items'] {
    this.counts.flush();
    const metric = vscode.workspace.getConfiguration('paraflow', state.document).get<string>('statistics.metric', 'auto');
    const { stats, selected } = this.statisticsFor(state);
    return [
      { id: 'minutes', label: label('分钟', 'Minutes'), detail: amount(stats.minutes, selected?.minutes), checked: metric === 'minutes' },
      { id: 'lines', label: label('行', 'Lines'), detail: amount(stats.lines, selected?.lines), checked: metric === 'lines' },
      { id: 'words', label: label('词', 'Words'), detail: amount(stats.words, selected?.words), checked: metric === 'words' },
      { id: 'characters', label: label('字符', 'Characters'), detail: amount(stats.characters, selected?.characters), checked: metric === 'characters' },
      { id: 'auto', label: label('自动', 'Auto'), detail: stats.han ? label('字符', 'Characters') : label('词', 'Words'), checked: metric === 'auto' },
    ];
  }
  async acceptMenu(panel: vscode.WebviewPanel, message: StatusMenuAction) {
    const menu = this.pendingMenus.get(panel);
    if (!menu || message.id !== menu.id) return;
    this.pendingMenus.delete(panel);
    if (!message.item || this.active()?.panel !== panel || !menu.items.some(item => item.id === message.item)) return;
    if (menu.kind === 'mode') {
      await vscode.commands.executeCommand('paraflow.' + ({ LivePreview: 'live', ReadingView: 'reading', SourceMode: 'source' }[message.item as ParaFlowMode]));
    } else {
      const state = this.panels.get(panel); if (!state) return;
      const config = vscode.workspace.getConfiguration('paraflow', state.document);
      const scope = config.inspect('statistics.metric');
      // This is a window-scoped setting. In a single-folder workspace inspect
      // can report the same value as both workspace and folder; folder writes
      // are rejected for this scope.
      const target = scope?.workspaceValue !== undefined ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
      await config.update('statistics.metric', message.item, target);
    }
  }
  private command(id: string, run: () => unknown) {
    this.context.subscriptions.push(vscode.commands.registerCommand(id, () => {
      const operation = this.operation.then(run);
      this.operation = operation.catch(e => { void vscode.window.showErrorMessage(`ParaFlow: ${String(e)}`); });
      return this.operation;
    }));
  }
  rejectSwitch(panel: vscode.WebviewPanel, id: number, error: string) {
    const pending = this.transition;
    if (pending?.panel !== panel || pending.id !== id) return;
    pending.error = error;
    this.updates.fire();
  }
  private until(panel: vscode.WebviewPanel, test: () => boolean) {
    return new Promise<void>((resolve, reject) => {
      const finish = (error?: string) => {
        clearTimeout(timer);
        listener.dispose();
        if (error) reject(Error(error)); else resolve();
      };
      const check = () => {
        if (!this.panels.has(panel)) finish('The editor was closed.');
        else if (this.transition?.error) finish(this.transition.error);
        else if (test()) finish();
      };
      const listener = this.updates.event(check);
      const timer = setTimeout(() => finish('Mode transition did not finish.'), 10000);
      check();
    });
  }
  register(panel: vscode.WebviewPanel, document: vscode.TextDocument) {
    const state: PanelState = { document, mode: 'LivePreview', contentFocus: false, mounted: false };
    this.panels.set(panel, state); this.refresh();
    return state;
  }
  active(): { document: vscode.TextDocument; mode: ParaFlowMode; panel: vscode.WebviewPanel } | undefined {
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    if (!(tab?.input instanceof vscode.TabInputCustom) || tab.input.viewType !== 'paraflow.editor') return;
    const uri = tab.input.uri.toString();
    const entry = [...this.panels].find(([panel, state]) => panel.active && panel.viewColumn === tab.group.viewColumn && state.document.uri.toString() === uri);
    return entry && { document: entry[1].document, mode: entry[1].mode, panel: entry[0] };
  }
  async switch(mode: ParaFlowMode) {
    const active = this.active(); if (!active || mode === active.mode) return;
    const panel = active.panel;
    await this.until(panel, () => !!this.panels.get(panel)?.mounted);
    const requestId = ++this.switchSerial;
    this.transition = { panel, id: requestId };
    try {
      if (!await panel.webview.postMessage({ type: 'switchMode', mode, requestId }))
        throw Error('The editor is unavailable.');
      await this.until(panel, () => this.panels.get(panel)?.mode === mode);
    } finally { this.transition = undefined; }
  }
  update(panel: vscode.WebviewPanel, value: Partial<PanelState>) {
    const state = this.panels.get(panel);
    if (value.mode && value.mode !== state?.mode && this.counts.waitingFor(panel)) this.counts.cancel();
    if (state) Object.assign(state, value);
    this.refresh();
  }
  remove(panel: vscode.WebviewPanel) { this.pendingMenus.delete(panel); this.panels.delete(panel); this.refresh(); }
  refresh() {
    this.updates.fire();
    const active = this.active(); const state = active?.panel && this.panels.get(active.panel);
    const context = `${!!active}|${active?.mode === 'SourceMode'}|${!!state && state.contentFocus}`;
    if (context !== this.lastContext) {
      this.lastContext = context;
      void vscode.commands.executeCommand('setContext', 'paraflow.active', !!active);
      void vscode.commands.executeCommand('setContext', 'paraflow.sourceActive', active?.mode === 'SourceMode');
      void vscode.commands.executeCommand('setContext', 'paraflow.contentFocus', !!state && state.contentFocus);
    }
    this.changed();
    if (!active) { this.counts.cancel(); this.modeBar.hide(); this.countBar.hide(); return; }
    const config = vscode.workspace.getConfiguration('paraflow', active.document);
    const icon = { LivePreview: 'edit', ReadingView: 'book', SourceMode: 'code' }[active.mode];
    const display = config.get<string>('mode.display', 'iconAndText');
    this.modeBar.text = display === 'icon' ? `$(${icon})` : display === 'text' ? active.mode : `$(${icon}) ${active.mode}`;
    this.modeBar.tooltip = `${active.mode}\nCtrl+/ → ${toggleMode(active.mode, 'source')}\nCtrl+E → ${toggleMode(active.mode, 'reading')}`;
    this.modeBar.accessibilityInformation = { label: `ParaFlow ${active.mode}. ${label('选择模式', 'Choose mode')}` };
    if (config.get<boolean>('mode.enabled', true)) this.modeBar.show(); else this.modeBar.hide();
    this.refreshCounts(active, config);
  }
  private refreshCounts(active = this.active(), config = active && vscode.workspace.getConfiguration('paraflow', active.document)) {
    if (!active || active.document.isClosed || !config?.get<boolean>('statistics.enabled', true)) {
      this.counts.cancel();
      this.countBar.hide();
      return;
    }
    // A selection or focus message following an edit must not force a full recount.
    if (this.counts.waitingFor(active.panel)) return;
    this.counts.cancel();
    const { stats, selected } = this.statisticsFor(this.panels.get(active.panel)!);
    let metric = config.get<string>('statistics.metric', 'auto'); if (metric === 'auto') metric = stats.han ? 'characters' : 'words';
    const units = { characters: label('字符', 'Characters'), words: label('词', 'Words'), lines: label('行', 'Lines'), minutes: label('分钟', 'min') };
    const key = metric as keyof typeof units;
    this.countBar.text = amount(stats[key], selected?.[key]) + ' ' + units[key];
    this.countBar.accessibilityInformation = { label: this.countBar.text };
    const tooltip = new vscode.MarkdownString();
    tooltip.appendText(`${active.document.uri.fsPath}\n`);
    for (const name of Object.keys(units) as (keyof typeof units)[])
      tooltip.appendText('\n' + amount(stats[name], selected?.[name]) + ' ' + units[name]);
    tooltip.appendText(label('\n\n基于完整 Markdown 源码。字符按 Unicode 码点计，排除空白；包含标点、Markdown 标记、代码、公式与注释。词数使用 ICU 中英文分词，数字计词，标点不计。中英混排含汉字时自动显示字符数。阅读时间按每分钟 400 汉字 + 200 非汉语词估算。阅读视图选区按选中的可见文字统计。', '\n\nFull Markdown source: non-whitespace Unicode code points including punctuation, markup, code, math and comments. Words use ICU Chinese/English segmentation; numbers count, punctuation does not. Auto uses characters when Han text is present. Reading time: 400 Han characters plus 200 other words per minute. Reading selections count selected visible text.'));
    this.countBar.tooltip = tooltip; this.countBar.show();
  }
  inspect() {
    const active = this.active();
    const config = active && vscode.workspace.getConfiguration('paraflow', active.document);
    return { mode: active?.mode, uri: active?.document.uri.toString(), statistics: this.countBar.text, modeText: this.modeBar.text,
      statisticsEnabled: !!config?.get('statistics.enabled', true), modeEnabled: !!config?.get('mode.enabled', true) };
  }
}
