import { updatePreferences } from './preferences';
import { EditorView } from '@codemirror/view';
import { Compartment, StateEffect } from '@codemirror/state';
const appearanceRefresh = new WeakMap<EditorView, Compartment>();
import { DOCUMENT_THEME_CSS, documentTheme } from '../core/editor/themes/documentThemes';

const ids = new Set(['github', 'newsprint', 'night', 'pixyll', 'whitey']);
const properties = ['font-family', 'font-size', 'foreground', 'background', 'accent'];
export function configureAppearance(id: string, settings: Record<string, unknown> = {}) {
  const root = document.documentElement;
  let style = document.getElementById('paraflow-content-theme');
  if (!style) { style = document.createElement('style'); style.id = 'paraflow-content-theme'; style.textContent = DOCUMENT_THEME_CSS; document.head.prepend(style); }
  for (const key of properties) root.style.removeProperty('--paraflow-' + key);
  delete root.dataset.paraflowTheme; delete root.dataset.paraflowColorScheme;
  document.body.dataset.contentTheme = ids.has(id) ? id : 'vscode';
  const theme = ids.has(id) ? documentTheme(id) : undefined;
  if (theme) {
    root.dataset.paraflowTheme = id;
    root.dataset.paraflowColorScheme = theme.dark ? 'dark' : 'light';
    root.style.setProperty('--paraflow-font-family', theme.font!);
    if (id !== 'pixyll') root.style.setProperty('--paraflow-font-size', `${theme.size}px`);
    root.style.setProperty('--paraflow-foreground', theme.colors![0]);
    root.style.setProperty('--paraflow-background', theme.colors![1]);
    root.style.setProperty('--paraflow-accent', theme.accent);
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
  const flags = document.body.dataset;
  flags.marker = String(settings['lists.markerStyle'] ?? 'layered');
  flags.spacing = String(settings['editing.paragraphSpacing'] != null);
  flags.indent = String(!!settings['editing.paragraphIndent']);
  flags.wrapCells = String(settings['tables.wordWrap'] !== false);
  flags.confirmMerge = String(settings['tables.confirmMerge'] !== false);
  flags.disableTextDrag = String(settings['editing.disableSelectedTextDrag'] !== false);
  flags.hideDragCaret = String(settings['editing.hideCaretWhileDragSelecting'] !== false);
  updatePreferences(settings);
  for (const reading of document.querySelectorAll<HTMLElement>('.paraflow-reading')) {
    if (theme) reading.dataset.paraflowTheme = id;
    else delete reading.dataset.paraflowTheme;
  }
  for (const node of document.querySelectorAll<HTMLElement>('.cm-editor')) {
    const view = EditorView.findFromDOM(node); if (!view) continue;
    // Root CSS variables can change line geometry while the flex content box
    // keeps its height. A CM theme transaction invalidates its cached line
    // measurements; requestMeasure alone does not do so in that case.
    let compartment = appearanceRefresh.get(view);
    const themeExtension = EditorView.theme({});
    if (compartment) view.dispatch({ effects: compartment.reconfigure(themeExtension) });
    else {
      compartment = new Compartment(); appearanceRefresh.set(view, compartment);
      view.dispatch({ effects: StateEffect.appendConfig.of(compartment.of(themeExtension)) });
    }
    view.requestMeasure();
  }
}
