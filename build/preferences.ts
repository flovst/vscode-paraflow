import { DEFAULT_EDITOR_DISPLAY, type EditorDisplaySettings, type EditorDisplayPreference } from '../core/editor/displayPreference';

declare const ParaFlowMathJax: { render: import('../core/markdown/mathSequence').SequenceRenderer };
const listeners = new Set<(key: keyof EditorDisplaySettings) => void>();
let current = { ...DEFAULT_EDITOR_DISPLAY, disableSelectedTextDrag: true };
export const editorDisplay: EditorDisplayPreference = {
  get: () => current,
  subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
};

const keys = {
  'editing.disableSelectedTextDrag':'disableSelectedTextDrag', 'editing.htmlBreakMarkers':'htmlBreakMarkersEnabled',
  'editing.calloutStyle':'calloutStyle', 'editing.detailsHoverBackground':'detailsHoverBackground',
  'editing.bodyTabMode':'bodyTabMode', 'editing.bodyTabSize':'bodyTabSize',
  'codeBlocks.wordWrap':'codeWordWrap', 'codeBlocks.lineNumbers':'codeLineNumbers',
  'codeBlocks.languageLabel':'codeLanguagePosition', 'images.center':'imageCenter',
  'images.revealSource':'imageSourceReveal', 'comments.display':'commentDisplay',
  'paste.source':'sourcePasteMode', 'paste.livePreview':'livePreviewPasteMode', 'paste.closeCodeFences':'pasteCloseCodeFences',
  'source.activeLine':'sourceActiveLine', 'source.whitespace':'sourceWhitespace', 'source.newlineMarkers':'sourceNewlineMarkers',
  'source.indentGuides':'sourceIndentGuides', 'source.tabSize':'sourceTabSize', 'source.scrollLimit':'sourceScrollLimit',
  'source.lineNumberStyle':'sourceLineNumberStyle', 'source.lineNumberPosition':'sourceLineNumberPosition',
} as const;

export function updatePreferences(settings: Record<string, unknown>) {
  const next = { ...DEFAULT_EDITOR_DISPLAY, disableSelectedTextDrag: true };
  for (const [key, field] of Object.entries(keys))
    if (key in settings) Object.assign(next, { [field]: settings[key] });
  next.editLinksOnPlainClick = settings['editing.linkClickAction'] !== 'open';
  const numbering = settings['math.numbering'];
  const math: EditorDisplaySettings['math'] = {
    renderer: settings['math.engine'] === 'mathjax' && typeof ParaFlowMathJax !== 'undefined' ? ParaFlowMathJax.render : undefined,
    extendedCommands: settings['math.extendedCommands'] !== false,
    documentMacros: settings['math.documentMacros'] !== false,
    numbering: numbering === 'none' || numbering === 'all' ? numbering : 'ams',
    references: settings['math.references'] === true,
    preamble: typeof settings['math.preamble'] === 'string' && settings['math.documentMacros'] !== false ? settings['math.preamble'] : '',
  };
  next.math = (Object.keys(math) as (keyof typeof math)[]).every(key => math[key] === current.math[key]) ? current.math : math;
  if (settings['source.lineNumbers'] === false) next.sourceLineNumberStyle = 'off';
  const changed = (Object.keys(next) as (keyof EditorDisplaySettings)[]).find(key => current[key] !== next[key]);
  if (changed) {
    current = next;
    // All subscribers read the complete snapshot, so one transaction batch suffices.
    for (const notify of listeners) notify(changed);
  }
}
