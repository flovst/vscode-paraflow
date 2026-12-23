import * as vscode from 'vscode';

type ThemeValue = 'vscode' | 'github' | 'newsprint' | 'night' | 'pixyll' | 'whitey';
type SchemeValue = 'auto' | 'light' | 'dark';
export type AppearanceKey = 'theme' | 'appearance.colorScheme' | 'appearance.accentColor';

const themes: readonly { value: ThemeValue; label: string; description: string; dark: boolean }[] = [
  { value: 'vscode', label: 'VS Code', description: 'Use the VS Code document palette.', dark: false },
  { value: 'github', label: 'GitHub', description: 'A GitHub-style palette that follows VS Code light or dark mode.', dark: false },
  { value: 'newsprint', label: 'Newsprint', description: 'A warm paper palette for light reading.', dark: false },
  { value: 'night', label: 'Night', description: 'A fixed dark palette for focused reading.', dark: true },
  { value: 'pixyll', label: 'Pixyll', description: 'A compact editorial palette with adaptive colors.', dark: false },
  { value: 'whitey', label: 'Whitey', description: 'A clean light palette with high contrast.', dark: false },
];

export class ThemeManager {
  private panel?: vscode.WebviewPanel;
  private owner?: { document: vscode.TextDocument; panel: vscode.WebviewPanel };
  constructor(
    private readonly active: () => { document: vscode.TextDocument; panel: vscode.WebviewPanel } | undefined,
    private readonly preview: (key: AppearanceKey, value: string) => void,
  ) {}

  open() {
    const current = this.active();
    if (!current) return;
    if (!this.panel) {
      this.owner = current;
      const zh = vscode.env.language.toLowerCase().startsWith('zh');
      this.panel = vscode.window.createWebviewPanel(
        'paraflow.themeManager', zh ? 'ParaFlow 主题' : 'ParaFlow Themes',
        vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true },
      );
      this.panel.onDidDispose(() => {
        this.panel = undefined;
        this.owner = undefined;
      });
      this.panel.webview.onDidReceiveMessage(message => {
        if (message?.type !== 'set' || !(['theme', 'appearance.colorScheme', 'appearance.accentColor'] as string[]).includes(message.key) || typeof message.value !== 'string') return;
        const active = this.owner ?? this.active();
        if (!active) return;
        const config = vscode.workspace.getConfiguration('paraflow', active.document);
        const scope = config.inspect(message.key);
        const target = scope?.workspaceFolderValue !== undefined && vscode.workspace.workspaceFile
          ? vscode.ConfigurationTarget.WorkspaceFolder
          : scope?.workspaceValue !== undefined ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
        this.preview(message.key, message.value);
        void config.update(message.key, message.value, target).then(() => this.refresh(), error =>
          void vscode.window.showErrorMessage(`ParaFlow: ${String(error)}`));
      });
    } else this.panel.reveal(vscode.ViewColumn.Active, false);
    this.refresh();
  }

  refresh() {
    if (!this.panel) return;
    const current = this.owner ?? this.active();
    if (!current) return;
    const config = vscode.workspace.getConfiguration('paraflow', current.document);
    this.panel.webview.html = this.html(vscode.env.language.toLowerCase().startsWith('zh'));
    const state = { type: 'state', theme: config.get<ThemeValue>('theme', 'vscode'), scheme: config.get<SchemeValue>('appearance.colorScheme', 'auto'), accent: config.get<string>('appearance.accentColor', '') };
    setTimeout(() => { void this.panel?.webview.postMessage(state); }, 0);
  }

  private html(zh: boolean) {
    const title = zh ? '主题管理' : 'Theme management';
    const intro = zh ? '选择正文主题和配色。其它编辑行为继续使用 VS Code 设置。' : 'Choose the content theme and color scheme. Other editor behavior stays in VS Code Settings.';
    const scheme = zh ? '配色模式' : 'Color scheme';
    const accent = zh ? '主题色' : 'Theme color';
    const follow = zh ? '跟随 VS Code' : 'Follow VS Code';
    const descriptions: Record<ThemeValue, string> = {
      vscode: zh ? '使用 VS Code 正文配色。' : themes[0].description,
      github: zh ? 'GitHub 风格配色，跟随 VS Code 明暗模式。' : themes[1].description,
      newsprint: zh ? '适合浅色阅读的暖色纸张配色。' : themes[2].description,
      night: zh ? '适合专注阅读的固定深色配色。' : themes[3].description,
      pixyll: zh ? '紧凑的编辑风格配色，支持明暗适配。' : themes[4].description,
      whitey: zh ? '清爽的浅色配色，保持较高对比度。' : themes[5].description,
    };
    const cards = themes.map(theme => `<button class="card ${theme.dark ? 'dark' : ''}" data-theme="${theme.value}" aria-pressed="false"><span class="preview"><b>ParaFlow</b><i>Markdown editor</i></span><strong>${theme.label}</strong><small>${descriptions[theme.value]}</small></button>`).join('');
    return `<!doctype html><html><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';"></head><body><main><h1>${title}</h1><p class="intro">${intro}</p><section class="cards">${cards}</section><section class="scheme"><label for="scheme">${scheme}</label><select id="scheme"><option value="auto">${follow}</option><option value="light">${zh ? '浅色' : 'Light'}</option><option value="dark">${zh ? '深色' : 'Dark'}</option></select></section></main><script>
const api=acquireVsCodeApi(); let state={theme:'vscode',scheme:'auto',accent:''};
 function render(){document.querySelectorAll('[data-theme]').forEach(b=>{const on=b.dataset.theme===state.theme;b.ariaPressed=String(on);b.classList.toggle('selected',on)});document.querySelector('#scheme').value=state.scheme;const accentInput=document.querySelector('#accent');if(accentInput)accentInput.value=state.accent||'#4183c4'}
document.addEventListener('click',e=>{const b=e.target.closest('[data-theme]');if(!b)return;state.theme=b.dataset.theme;render();api.postMessage({type:'set',key:'theme',value:state.theme})});document.querySelector('#scheme').addEventListener('change',e=>{state.scheme=e.target.value;api.postMessage({type:'set',key:'appearance.colorScheme',value:state.scheme})});window.addEventListener('message',e=>{if(e.data?.type==='state'){state={theme:e.data.theme,scheme:e.data.scheme,accent:e.data.accent||''};render()}});render();
</script><section class="theme-options"><label for="accent">${accent}</label><input id="accent" type="color" value="#4183c4" aria-label="${accent}"><button id="accent-reset" type="button">${zh ? '恢复主题默认' : 'Reset theme color'}</button></section><script>document.querySelector('#accent').addEventListener('change',e=>{state.accent=e.target.value;api.postMessage({type:'set',key:'appearance.accentColor',value:state.accent})});document.querySelector('#accent-reset').addEventListener('click',()=>{state.accent='';render();api.postMessage({type:'set',key:'appearance.accentColor',value:''})});</script><style>
:root{color-scheme:light dark}*{box-sizing:border-box}body{margin:0;padding:32px;color:var(--vscode-foreground);background:var(--vscode-editor-background);font:var(--vscode-font-size) var(--vscode-font-family)}main{max-width:920px;margin:auto}h1{font-size:24px;font-weight:600;margin:0 0 8px}.intro{color:var(--vscode-descriptionForeground);margin:0 0 24px}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px}.card{display:flex;flex-direction:column;gap:10px;text-align:left;padding:12px;border:1px solid var(--vscode-panel-border);border-radius:6px;color:inherit;background:var(--vscode-sideBar-background);cursor:pointer}.card:hover,.card.selected{border-color:var(--vscode-focusBorder)}.card.selected{box-shadow:0 0 0 1px var(--vscode-focusBorder)}.preview{display:flex;flex-direction:column;gap:8px;min-height:88px;padding:14px;border-radius:4px;background:#fff;color:#24292f;font-family:Georgia,serif}.preview i{font-size:12px;color:#57606a}.card.dark .preview{background:#191919;color:#ddd}.card.dark .preview i{color:#aaa}.card small{color:var(--vscode-descriptionForeground);line-height:1.4}.scheme,.theme-options{display:flex;align-items:center;gap:12px;margin-top:24px}.scheme label,.theme-options label{font-weight:600}.scheme select{min-width:180px;padding:6px 8px;color:var(--vscode-dropdown-foreground);background:var(--vscode-dropdown-background);border:1px solid var(--vscode-dropdown-border)}.theme-options input{width:42px;height:28px;padding:2px;border:1px solid var(--vscode-dropdown-border);background:var(--vscode-dropdown-background)}
</style></body></html>`;
  }
}
