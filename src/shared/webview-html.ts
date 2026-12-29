export function renderWebview(asset: (name: string) => string, nonce: string, cspSource: string, resourceBase: string, nativeFind = false, testDriver = false, notePath = 'document.md', language = 'en', theme = 'vscode') {
  const zh = language.toLowerCase().startsWith('zh');
  const label = (cn: string, en: string) => zh ? cn : en;
  return `<!DOCTYPE html><html lang="${escapeAttribute(language)}"><head><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src ${cspSource}; script-src 'nonce-${nonce}' 'wasm-unsafe-eval'; style-src ${cspSource} 'unsafe-inline'; img-src ${cspSource} https: data:; media-src ${cspSource}; font-src ${cspSource} data:;">
      <link rel="stylesheet" href="${asset('webview.css')}"><link rel="stylesheet" href="${asset('katex/katex.min.css')}">
      <link rel="stylesheet" href="${asset('themes/fonts.css')}"><title>ParaFlow</title></head><body data-theme="${escapeAttribute(theme)}" data-test-driver="${testDriver}" data-native-find="${nativeFind}" data-note-path="${escapeAttribute(notePath)}" data-resource-base="${escapeAttribute(resourceBase)}" data-mermaid="${asset('mermaid.js')}" data-mathjax="${asset('mathjax.js')}" data-katex-css="${asset('katex/katex.min.css')}">
      <aside id="conflict" hidden role="alert"><span>${label('本地草稿待恢复。先保全草稿副本，再载入当前文件。', 'Local draft needs recovery. Preserve a copy before loading the current file.')}</span><button id="recover">${label('保全草稿副本', 'Preserve draft copy')}</button><button id="compare">${label('与当前文件比较', 'Compare with current file')}</button><button id="reload" disabled>${label('载入当前文件', 'Load current file')}</button></aside>
      <div id="editor" aria-label="${label('Markdown 编辑器', 'Markdown editor')}" data-vscode-context='{"webviewSection":"editor"}'></div>
      <script nonce="${nonce}" src="${asset('editor-core.js')}"></script><script nonce="${nonce}" src="${asset('webview.js')}"></script></body></html>`;
}
function escapeAttribute(value: string) { return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }
