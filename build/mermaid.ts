import type { MermaidPreviewRenderer } from '../core/editor/mermaidPreview';

async function loadRenderer(): Promise<MermaidPreviewRenderer> {
  // Only the parent Webview has VS Code's local resource service worker.
  const response = await fetch(document.body.dataset.mermaid!);
  if (!response.ok) throw new Error('Could not load Mermaid: ' + response.status);
  const source = await response.text();
  const stage = document.createElement('iframe');
  stage.tabIndex = -1;
  stage.setAttribute('aria-hidden', 'true');
  stage.inert = true;
  stage.style.cssText = 'position:fixed;left:-10000px;width:960px;height:640px;pointer-events:none';
  document.body.append(stage);
  try {
    const doc = stage.contentDocument!;
    const script = doc.createElement('script');
    script.nonce = document.querySelector<HTMLScriptElement>('script[nonce]')!.nonce;
    script.textContent = source;
    doc.head.append(script);
    script.remove();
    const runtime = stage.contentWindow as Window & { ParaFlowDiagrams: { render: MermaidPreviewRenderer } };
    return runtime.ParaFlowDiagrams.render;
  } catch (error) {
    stage.remove();
    throw error;
  }
}

// Mermaid's theme and rendering document are shared. Serialize draws and
// coalesce matching requests from the live and reading views.
let renderer: Promise<MermaidPreviewRenderer> | undefined;
let pending = Promise.resolve();
const cache = new Map<string, Promise<string | null>>();
export const renderMermaid: MermaidPreviewRenderer = (source, dark) => {
  const key = (dark ? 'D' : 'L') + source;
  const cached = cache.get(key);
  if (cached) return cached;
  const result = pending.then(async () => {
    const render = await (renderer ??= loadRenderer());
    return render(source, dark);
  }).catch(error => {
    renderer = undefined;
    cache.delete(key);
    console.warn('ParaFlow Mermaid', error);
    if (document.body.dataset.testDriver === 'true') document.body.dataset.mermaidError = String(error);
    return null;
  });
  pending = result.then(() => undefined);
  cache.set(key, result);
  if (cache.size > 32) cache.delete(cache.keys().next().value!);
  return result;
};
