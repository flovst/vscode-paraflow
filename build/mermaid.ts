import type { DiagramRenderer, DiagramKind } from '../core/editor/mermaidPreview';

import type { StageRenderer } from './diagram-stage';

async function loadRenderer(kind: DiagramKind): Promise<StageRenderer> {
  // Only the parent Webview has VS Code's local resource service worker.
  const response = await fetch(new URL(kind + '.js', document.body.dataset.mermaid!));
  if (!response.ok) throw new Error('Could not load ' + kind + ': ' + response.status);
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
    const runtime = stage.contentWindow as Window & { ParaFlowDiagrams: { render: StageRenderer } };
    return runtime.ParaFlowDiagrams.render;
  } catch (error) {
    stage.remove();
    throw error;
  }
}

// Each engine is loaded on first use. Both views share one cache per Webview.
const renderers = new Map<DiagramKind, Promise<StageRenderer>>();
let pending = Promise.resolve();
const cache = new Map<string, Promise<string | null>>();
export const renderDiagram: DiagramRenderer = (source, dark, kind) => {
  const key = kind + (dark ? ':D:' : ':L:') + source;
  const cached = cache.get(key);
  if (cached) return cached;
  const result = pending.then(async () => {
    if (!renderers.has(kind)) renderers.set(kind, loadRenderer(kind));
    const render = await renderers.get(kind)!;
    return render(source, dark);
  }).catch(error => {
    renderers.delete(kind);
    cache.delete(key);
    console.warn('ParaFlow ' + kind, error);
    if (document.body.dataset.testDriver === 'true') document.body.dataset.mermaidError = String(error);
    return null;
  });
  pending = result.then(() => undefined);
  cache.set(key, result);
  if (cache.size > 32) cache.delete(cache.keys().next().value!);
  return result;
};
