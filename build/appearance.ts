import { updatePreferences } from './preferences';
import { EditorView } from '@codemirror/view';
import { Compartment, StateEffect } from '@codemirror/state';
import { DOCUMENT_THEME_CSS, documentTheme, documentThemePalette } from '../core/editor/themes/documentThemes';

const appearanceRefresh = new Compartment();
const measureTheme = EditorView.theme({});
const ids = new Set(['github', 'newsprint', 'night', 'pixyll', 'whitey']);
const properties = ['font-family', 'font-size', 'foreground', 'background', 'accent'];
export function configureAppearance(id: string, settings: Record<string, unknown> = {}) {
  const root = document.documentElement;
  let style = document.getElementById('paraflow-content-theme');
  if (!style) {
    style = document.createElement('style');
    style.id = 'paraflow-content-theme';
    style.textContent = DOCUMENT_THEME_CSS;
    document.head.prepend(style);
    // A delayed font can rewrap a heading without resizing the editor.
    document.fonts?.addEventListener('loadingdone', refreshEditorLayout);
  }
  for (const key of properties) root.style.removeProperty('--paraflow-' + key);
  delete root.dataset.paraflowTheme; delete root.dataset.paraflowColorScheme;
  const imported = id === 'custom' && typeof settings['appearance.themeCSS'] === 'string';
  setContentStyle('paraflow-imported-theme', imported ? String(settings['appearance.themeCSS']) : '', settings['appearance.customTheme']);
  setContentStyle('paraflow-snippets', String(settings['appearance.snippets'] ?? ''));
  document.body.dataset.contentTheme = ids.has(id) || imported ? id : 'vscode';
  const theme = ids.has(id) ? documentTheme(id) : undefined;
  const scheme = settings['appearance.colorScheme'];
  const hostDark = settings['host.dark'] ?? document.body.matches('.vscode-dark, .vscode-high-contrast');
  const preferDark = scheme === 'dark' || (scheme !== 'light' && !!hostDark);
  if (imported) {
    const variant = settings['appearance.themeScheme'];
    root.dataset.paraflowTheme = id;
    root.dataset.paraflowColorScheme = variant === 'dark' || (variant !== 'light' && preferDark) ? 'dark' : 'light';
  }
  if (theme) {
    const dark = !!theme.dark || preferDark;
    const palette = documentThemePalette(id, dark) ?? theme;
    root.dataset.paraflowTheme = id;
    root.dataset.paraflowColorScheme = dark ? 'dark' : 'light';
    root.style.setProperty('--paraflow-font-family', theme.font!);
    if (id !== 'pixyll') root.style.setProperty('--paraflow-font-size', `${theme.size}px`);
    root.style.setProperty('--paraflow-foreground', palette.colors![0]);
    root.style.setProperty('--paraflow-background', palette.colors![1]);
    root.style.setProperty('--paraflow-accent', palette.accent);
  }
  for (const [key, variable, unit] of [
    ['fontFamily','font-family',''], ['fontSize','font-size','px'], ['fontWeight','font-weight',''],
    ['contentWidth','document-width','px'], ['lineHeight','document-line-height',''], ['accentColor','accent',''],
    ['paragraphSpacing','body-gap-override','em']
  ]) {
    const value = settings[(key === 'paragraphSpacing' ? 'editing.' : 'appearance.') + key];
    const prop = '--paraflow-' + variable;
    if (value != null && value !== '') root.style.setProperty(prop, String(value) + unit);
    else if (!properties.includes(variable)) root.style.removeProperty(prop);
  }
  const zoom = settings['appearance.editorZoom'];
  const scale = typeof zoom === 'number' && Number.isInteger(zoom) && zoom >= 80 && zoom <= 120 ? zoom / 100 : 1;
  root.style.setProperty('--paraflow-editor-zoom', String(scale));
  const flags = document.body.dataset;
  flags.marker = String(settings['lists.markerStyle'] ?? 'layered');
  flags.spacing = String(settings['editing.paragraphSpacing'] != null);
  flags.indent = String(!!settings['editing.paragraphIndent']);
  flags.wrapCells = String(settings['tables.wordWrap'] !== false);
  flags.confirmMerge = String(settings['tables.confirmMerge'] !== false);
  flags.disableTextDrag = String(settings['editing.disableSelectedTextDrag'] !== false);
  flags.hideDragCaret = String(settings['editing.hideCaretWhileDragSelecting'] !== false);
  root.style.setProperty('--paraflow-body-tab-display', settings['editing.bodyTabMode'] === 'tab-stops' ? 'inline' : 'inline-block');
  const tabSize = Number(settings['editing.bodyTabSize']);
  root.style.setProperty('--paraflow-body-tab-size', String(Number.isFinite(tabSize) && tabSize >= 2 && tabSize <= 32 ? tabSize : 8));
  updatePreferences(settings);
  for (const reading of document.querySelectorAll<HTMLElement>('.paraflow-reading')) {
    if (theme || imported) reading.dataset.paraflowTheme = id;
    else delete reading.dataset.paraflowTheme;
  }
  refreshEditorLayout();
}

function setContentStyle(id: string, css: string, version?: unknown) {
  let node = document.getElementById(id);
  if (!css) { node?.remove(); return; }
  if (!node) {
    node = document.createElement('style');
    node.id = id;
    document.head.insertBefore(node, document.getElementById('paraflow-snippets'));
  }
  if (typeof version === 'string' && version) {
    if (node.dataset.version === version) return;
    node.dataset.version = version;
  }
  if (node.textContent !== css) node.textContent = css;
}

function refreshEditorLayout() {
  for (const node of document.querySelectorAll<HTMLElement>('.cm-editor')) {
    const view = EditorView.findFromDOM(node); if (!view) continue;
    // Root CSS variables can change line geometry while the flex content box
    // keeps its height. A CM theme transaction invalidates its cached line
    // measurements; requestMeasure alone does not do so in that case.
    // Toggle one reusable extension instead of allocating a CSS module per preview.
    const current = appearanceRefresh.get(view.state);
    const effects = current === undefined
      ? StateEffect.appendConfig.of(appearanceRefresh.of(measureTheme))
      : appearanceRefresh.reconfigure(current === measureTheme ? [] : measureTheme);
    view.dispatch({ effects });
    view.requestMeasure();
  }
}
