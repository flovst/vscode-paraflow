import * as vscode from 'vscode';
import type { Snippets } from './snippets';
import type { ThemeLibrary } from './theme-library';
import { documentThemePalette } from '../../core/editor/themes/documentThemes';

const themes = { vscode: 'VS Code', github: 'GitHub', newsprint: 'Newsprint',
  night: 'Night', pixyll: 'Pixyll', whitey: 'Whitey' };

function validSetting(key: string, value: unknown) {
  switch (key) {
    case 'theme': return typeof value === 'string' && Object.hasOwn(themes, value);
    case 'appearance.colorScheme': return value === 'auto' || value === 'light' || value === 'dark';
    case 'appearance.accentColor': return typeof value === 'string' && /^(#[a-f0-9]{6})?$/i.test(value);
    case 'appearance.editorZoom': return typeof value === 'number' && Number.isInteger(value) && value >= 80 && value <= 120;
    default: return false;
  }
}

export class ThemeManager {
  private panel?: vscode.WebviewPanel;
  private owner?: vscode.TextDocument;

  constructor(private readonly active: () => vscode.TextDocument | undefined,
    private readonly library: ThemeLibrary, private readonly snippets: Snippets) {}

  open() {
    const current = this.active();
    if (!current) return;
    this.owner = current;
    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.Active, false);
      this.refresh();
      return;
    }
    const zh = vscode.env.language.toLowerCase().startsWith('zh');
    const panel = this.panel = vscode.window.createWebviewPanel(
      'paraflow.themeManager', zh ? 'ParaFlow 主题' : 'ParaFlow Themes',
      vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true },
    );
    panel.onDidDispose(() => {
      this.panel = undefined;
      this.owner = undefined;
    });
    panel.webview.onDidReceiveMessage(async message => {
      if (message?.type === 'ready') return this.refresh();
      const owner = this.owner;
      if (!owner || message?.owner !== owner.uri.toString()) return;
      const config = vscode.workspace.getConfiguration('paraflow', owner);
      const target = (...keys: string[]) => {
        const scopes = keys.map(key => config.inspect(key));
        if (vscode.workspace.workspaceFile && scopes.some(s => s?.workspaceFolderValue !== undefined))
          return vscode.ConfigurationTarget.WorkspaceFolder;
        return scopes.some(s => s?.workspaceValue !== undefined) ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
      };
      try {
        if (message.type === 'snippet') {
          return await this.snippets.action(owner.uri, message.action, message.name, message.enabled);
        }
        if (message.type === 'set' && validSetting(message.key, message.value))
          return await config.update(message.key, message.value, target(message.key));
        const item = message.type === 'import' ? await this.library.pick() : this.library.find(message.id);
        if (!item || owner !== this.owner) return;
        if (message.type === 'export') return await this.library.export(item);
        if (message.type === 'apply') {
          const scope = target('theme', 'appearance.customTheme');
          await config.update('appearance.customTheme', item.id, scope);
          await config.update('theme', 'custom', scope);
        }
        if (message.type === 'import' || message.type === 'preview') {
          const css = await this.library.css(item);
          if (owner !== this.owner) return;
          if (message.type === 'import') this.refresh(item.id);
          void panel.webview.postMessage({ type: 'preview', item, css, owner: message.owner, request: message.request });
        }
      } catch (error) {
        this.refresh();
        void vscode.window.showErrorMessage(`ParaFlow: ${String(error)}`);
      }
    });
    panel.webview.html = this.html(zh);
  }

  refresh(imported?: string) {
    if (!this.panel || !this.owner) return;
    const config = vscode.workspace.getConfiguration('paraflow', this.owner);
    const kind = vscode.window.activeColorTheme.kind;
    void this.panel.webview.postMessage({
      type: 'state', theme: config.get('theme', 'vscode'),
      owner: this.owner.uri.toString(), snippets: this.snippets.list(this.owner.uri)?.map(({ name, enabled, error }) => ({ name, enabled, error })),
      imported, library: this.library.list, custom: config.get('appearance.customTheme', ''),
      scheme: config.get('appearance.colorScheme', 'auto'),
      accent: config.get('appearance.accentColor', ''),
      zoom: config.get('appearance.editorZoom', 100),
      dark: kind === vscode.ColorThemeKind.Dark || kind === vscode.ColorThemeKind.HighContrast,
    });
  }

  private html(zh: boolean) {
    const title = zh ? '主题管理' : 'Theme management';
    const light = zh ? '浅色' : 'Light';
    const dark = zh ? '深色' : 'Dark';
    const follow = zh ? '跟随 VS Code' : 'Follow VS Code';
    const sun = '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>';
    const moon = '<path d="M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z"/>';
    const icon = (label: string, shape: string) => `<svg role="img" aria-label="${label}" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><title>${label}</title>${shape}</svg>`;
    const cards = Object.entries(themes).map(([id, label]) => {
      const day = documentThemePalette(id, false), night = documentThemePalette(id, true);
      const native = id === 'vscode';
      const palette = (day ?? night)?.colors;
      const colors = palette ? `--ink:${palette[0]};--paper:${palette[1]};--accent:${(day ?? night)!.accent};` : '';
      const dim = night?.colors ? `--dark-ink:${night.colors[0]};--dark-paper:${night.colors[1]};--dark-accent:${night.accent}` : '';
      return `<button class="card" data-theme="${id}" aria-pressed="false" style="${colors}${dim}">
        <span class="preview"><b>ParaFlow</b><span>Markdown <i>editor</i></span></span>
        <span class="caption"><strong>${label}</strong>${native || day ? icon(light,sun) : ''}${native || night ? icon(dark,moon) : ''}</span>
      </button>`;
    }).join('');
    return `<!doctype html><html lang="${zh ? 'zh-CN' : 'en'}"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:; script-src 'unsafe-inline';">
<style>
*{box-sizing:border-box}
body{margin:0;padding:clamp(12px,4vw,32px);color:var(--vscode-foreground);background:var(--vscode-editor-background);font:var(--vscode-font-size) var(--vscode-font-family)}
main{max-width:920px;margin:auto}h1{font-size:24px;font-weight:600;margin:0 0 8px}
p{color:var(--vscode-descriptionForeground);margin:0 0 24px;line-height:1.55}
.cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
button,input,select{font:inherit;color:inherit;accent-color:var(--vscode-focusBorder)}
button{cursor:pointer;border:1px solid transparent;border-radius:3px;padding:5px 10px;color:var(--vscode-button-secondaryForeground);background:var(--vscode-button-secondaryBackground)}
button:hover{background:var(--vscode-button-secondaryHoverBackground)}
.card,.card:hover{display:grid;gap:10px;text-align:left;padding:12px;border:1px solid var(--vscode-panel-border);border-radius:6px;color:inherit;background:var(--vscode-sideBar-background)}
.card:hover,.card[aria-pressed=true]{border-color:var(--vscode-focusBorder)}
.card[aria-pressed=true]{box-shadow:0 0 0 1px var(--vscode-focusBorder)}
:focus-visible{outline:1px solid var(--vscode-focusBorder);outline-offset:3px}
.caption,.option,.zoom{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.caption strong{margin-right:auto}
.preview{display:grid;align-content:center;gap:8px;min-height:88px;padding:14px;border-radius:4px;background:var(--paper,var(--vscode-editor-background));color:var(--ink,var(--vscode-editor-foreground))}
.preview b{font-size:17px}.preview i{color:var(--accent,var(--vscode-textLink-foreground))}
.dark .preview{--ink:var(--dark-ink);--paper:var(--dark-paper);--accent:var(--dark-accent)}
#snippets{border-top:1px solid var(--vscode-panel-border);padding-top:16px}
#files label{display:flex;gap:8px;align-items:center;padding:6px 0;overflow-wrap:anywhere}
#files small{color:var(--vscode-errorForeground)}
#snippet-info{margin:8px 0;font-size:small}
#installed{max-width:100%;min-width:12em}
#sample{margin-top:12px;border:1px solid var(--vscode-panel-border);border-radius:6px;overflow:hidden}
#sample[hidden],#actions[hidden]{display:none}
#actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
#apply{color:var(--vscode-button-foreground);background:var(--vscode-button-background)}
button:disabled{opacity:.6;cursor:default}
.options{display:grid;gap:16px;margin-top:24px}.option>label{flex:0 0 8em;font-weight:600}
select,input[type=color]{padding:5px;color:var(--vscode-dropdown-foreground);background:var(--vscode-dropdown-background);border:1px solid var(--vscode-dropdown-border);max-width:100%}
input[type=color]{width:46px;height:30px;padding:2px}.zoom{flex:1 1 170px;max-width:340px;flex-wrap:nowrap}
input[type=range]{min-width:60px;flex:1;margin:0}output{min-width:4em;text-align:right;font-variant-numeric:tabular-nums}
@media(max-width:720px){.cards{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:460px){.cards{grid-template-columns:minmax(0,1fr)}.option>label{flex-basis:100%}}
</style></head><body><main>
<h1>${title}</h1><p>${zh ? '太阳和月亮表示主题支持的浅色与深色配色。VS Code 主题始终跟随工作台。' : 'Sun and moon icons show support for light and dark colors. The VS Code theme follows the workbench.'}</p>
<section class="cards" aria-label="${title}">${cards}</section>
<section class="options">
<section>
<div class="option">
<label for="installed">${zh?'自定义主题':'Custom themes'}</label>
<button id="import">${zh?'导入 ZIP…':'Import ZIP…'}</button>
<div id="actions" hidden>
<select id="installed"></select>
<button id="apply" disabled>${zh?'应用':'Apply'}</button>
<button id="export" disabled>${zh?'导出 ZIP…':'Export ZIP…'}</button>
</div>
</div>
<div id="sample" hidden></div>
</section>
<div class="option scheme"><label for="scheme">${zh?'配色模式':'Color scheme'}</label>
<select id="scheme"><option value="auto">${follow}</option><option value="light">${light}</option><option value="dark">${dark}</option></select></div>
<div class="option theme-options"><label for="accent">${zh?'主题色':'Theme color'}</label>
<input id="accent" type="color"><button id="accent-reset">${zh?'恢复主题默认':'Reset theme color'}</button></div>
<div class="option"><label for="zoom">${zh?'正文缩放':'Editor zoom'}</label>
<span class="zoom"><input id="zoom" type="range" min="80" max="120" step="1" value="100"><output for="zoom">100%</output></span>
<button id="zoom-reset">${zh?'恢复 100%':'Reset to 100%'}</button></div>
<section id="snippets">
<div class="option"><strong>CSS ${zh?'片段':'snippets'}</strong>
<button id="folder">${zh?'打开目录':'Open folder'}</button>
<button id="refresh">${zh?'刷新列表':'Refresh'}</button>
</div>
<p id="snippet-info"></p><div id="files"></div>
</section>
</section></main>
<script>
const api=acquireVsCodeApi(), q=s=>document.querySelector(s);
const zoom=q('#zoom'), accent=q('#accent'), scheme=q('#scheme');
const set=(key,value)=>api.postMessage({type:'set',key,value,owner});
const showZoom=()=>{q('output').textContent=zoom.value+'%';zoom.setAttribute('aria-valuetext',zoom.value+'%')};
let hostDark=false, color='', active='', request=0, shown='';
const installed=q('#installed'), shadow=q('#sample').attachShadow({mode:'open'});
shadow.innerHTML='<style>.page{padding:20px 24px;background:var(--paraflow-background,var(--vscode-editor-background));color:var(--paraflow-foreground,var(--vscode-editor-foreground));font:var(--paraflow-font-size,16px)/var(--paraflow-document-line-height,1.6) var(--paraflow-font-family,serif)}h1,p{margin:0}h1{margin-bottom:.4em}a{color:var(--paraflow-accent,var(--vscode-textLink-foreground))}</style><style id="theme"></style><div class="page"><div id="editor"><div class="paraflow-reading"><article><h1>ParaFlow</h1><p>${zh?'预览正文、':'Preview text, '}<strong>${zh?'粗体':'bold'}</strong>${zh?'和':' and '}<a>${zh?'链接':'links'}</a>${zh?'。':'.'}</p></article></div></div></div>';
const page=shadow.querySelector('.page');
function preview(id){
  shown='';q('#sample').hidden=true;q('#apply').disabled=q('#export').disabled=true;
  if(id)api.postMessage({type:'preview',id,owner,request:++request});
}
installed.onchange=()=>preview(installed.value);
q('#import').onclick=()=>api.postMessage({type:'import',owner,request:++request});
for(const type of ['apply','export'])q('#'+type).onclick=()=>{if(shown)api.postMessage({type,id:shown,owner})};
let owner='';
function snippet(action,name,enabled){api.postMessage({type:'snippet',action,name,enabled,owner})}
q('#folder').onclick=()=>snippet('folder');
q('#refresh').onclick=()=>snippet('refresh');
function showFiles(s){
  owner=s.owner;
  q('#folder').disabled=q('#refresh').disabled=!s.snippets;
  q('#snippet-info').textContent=s.snippets?'.vscode/paraflow/snippets/*.css':'${zh?'请打开受信任的工作区文件夹。':'Open a trusted workspace folder.'}';
  q('#files').replaceChildren(...(s.snippets||[]).map(file=>{
    const label=document.createElement('label'),input=document.createElement('input');
    input.type='checkbox';input.checked=file.enabled;
    input.onchange=()=>snippet('toggle',file.name,input.checked);
    label.append(input,document.createTextNode(file.name));
    if(file.error){const error=document.createElement('small');error.textContent=file.error;label.append(error)}
    return label;
  }));
}
function paint(){
  q('.cards').classList.toggle('dark',scheme.value==='dark'||(scheme.value==='auto'&&hostDark));
  const requested=scheme.value==='auto'?(hostDark?'dark':'light'):scheme.value;
  page.dataset.paraflowColorScheme=page.dataset.scheme==='adaptive'?requested:page.dataset.scheme;
  q('#apply').disabled=!shown||shown===active;
  q('#apply').textContent=shown&&shown===active?'${zh?'使用中':'In use'}':'${zh?'应用':'Apply'}';
  const preview=q('[aria-pressed=true] .preview i');
  const rgb=preview && getComputedStyle(preview).color.match(/[0-9]+/g);
  const fallback=rgb && rgb.length>=3 ? '#'+rgb.slice(0,3).map(c=>Number(c).toString(16).padStart(2,'0')).join('') : '#4183c4';
  accent.value=color||fallback;
}
const select=id=>{for(const card of document.querySelectorAll('[data-theme]')) card.setAttribute('aria-pressed',String(card.dataset.theme===id));paint()};
q('.cards').onclick=e=>{const card=e.target.closest('[data-theme]');if(card){select(card.dataset.theme);set('theme',card.dataset.theme)}};
scheme.onchange=()=>{paint();set('appearance.colorScheme',scheme.value)};
accent.onchange=()=>{color=accent.value;set('appearance.accentColor',color)};
q('#accent-reset').onclick=()=>{color='';paint();set('appearance.accentColor','')};
zoom.oninput=showZoom;
zoom.onchange=()=>set('appearance.editorZoom',Number(zoom.value));
q('#zoom-reset').onclick=()=>{zoom.value=100;showZoom();zoom.onchange()};
window.addEventListener('message',e=>{
  const s=e.data;
  if(s?.type==='preview'&&s.owner===owner&&s.request===request){
    shown=installed.value=s.item.id;
    page.dataset.scheme=s.item.scheme;
    shadow.querySelector('#theme').textContent=s.css.replaceAll(':root','.page');
    q('#sample').hidden=q('#export').disabled=false;
    paint();return;
  }
  if(s?.type!=='state')return;
  const prior=owner===s.owner?installed.value:'';
  showFiles(s);
  active=s.theme==='custom'?s.custom:'';
  q('#actions').hidden=!s.library.length;
  const names=new Set(), repeated=new Set();
  for(const item of s.library){if(names.has(item.name))repeated.add(item.name);names.add(item.name)}
  installed.replaceChildren(...s.library.map(item=>{
    const option=document.createElement('option');option.value=item.id;
    option.textContent=repeated.has(item.name)?item.name+' ('+item.id.slice(-6)+')':item.name;
    option.title=item.id;return option;
  }));
  const selected=s.imported||prior||active||installed.value;
  if(s.library.some(t=>t.id===selected))installed.value=selected;
  if(!s.imported&&installed.value!==shown)preview(installed.value);
  hostDark=s.dark;color=s.accent;scheme.value=s.scheme;zoom.value=s.zoom;showZoom();select(s.theme);
});
api.postMessage({type:'ready'});
</script></body></html>`;
  }
}
