import mermaid from 'mermaid';
import type { MermaidPreviewRenderer } from '../core/editor/mermaidPreview';

// An offscreen document gives Mermaid its own layout and selector scope.
const policy = document.createElement('meta');
policy.httpEquiv = 'Content-Security-Policy';
policy.content = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
document.head.append(policy);

let next = 0;
export function removeMermaidShadows(root: SVGSVGElement): void {
  for (const element of root.querySelectorAll<SVGElement>('[filter], [style]')) {
    if (/shadow/i.test(element.getAttribute('filter') ?? '')) element.removeAttribute('filter');
    if (/shadow/i.test(element.style.filter)) element.style.removeProperty('filter');
  }
}

export const render: MermaidPreviewRenderer = async (source, dark) => {
  try {
    mermaid.initialize({
      startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true,
      htmlLabels: false, theme: dark ? 'dark' : 'neutral', fontFamily: 'system-ui, sans-serif',
      // The neo look injects filter rules in an SVG stylesheet.
      themeVariables: { dropShadow: 'none' },
      // Classic uses 8-unit arrows. Dagre keeps incoming edges apart at shared targets.
      flowchart: { look: 'classic', layout: 'dagre', minNodeWidth: 0, wrappingWidth: 200 },
      secure: ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'maxEdges',
        'suppressErrorRendering', 'htmlLabels', 'theme', 'themeCSS', 'flowchart'],
    });
    const { svg } = await mermaid.render('paraflow-diagram-' + ++next, source);
    const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
    if (!(root instanceof SVGSVGElement)) return null;
    removeMermaidShadows(root);
    // Images need intrinsic dimensions. Mermaid normally sets width to 100%.
    const box = root.viewBox.baseVal;
    if (box.width > 0 && box.height > 0) {
      const width = root.style.maxWidth.endsWith('px') ? parseFloat(root.style.maxWidth) : box.width;
      root.setAttribute('width', String(width));
      root.setAttribute('height', String(box.height * width / box.width));
    }
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(root));
  } catch {
    return null;
  } finally {
    document.body.replaceChildren();
  }
};
