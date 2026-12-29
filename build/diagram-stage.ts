export type StageRenderer = (source: string, dark: boolean) => Promise<string | null>;

// The frame inherits the Webview nonce. Limit further loads to the embedded
// Graphviz module. Render only a static SVG image in the document itself.
export function stage(draw: (source: string, dark: boolean) => SVGSVGElement | Promise<SVGSVGElement>, wasm = false): StageRenderer {
  const policy = document.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'" +
    (wasm ? "; script-src 'wasm-unsafe-eval'" : '');
  document.head.append(policy);
  return async (source, dark) => {
    if (!source.trim()) return null;
    try {
      const root = await draw(source, dark);
      if (!(root instanceof SVGSVGElement)) return null;
      root.querySelectorAll('script,foreignObject,image,iframe,animate,set,animateTransform').forEach(node => node.remove());
      for (const el of [root, ...root.querySelectorAll('*')]) {
        for (const attr of Array.from(el.attributes)) {
          if (attr.name.startsWith('on') || (attr.localName === 'href' && !attr.value.startsWith('#')))
            el.removeAttributeNode(attr);
        }
      }
      const box = root.viewBox.baseVal;
      if (box.width && box.height) {
        root.setAttribute('width', String(box.width));
        root.setAttribute('height', String(box.height));
      }
      return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(root));
    } catch {
      return null;
    } finally {
      document.body.replaceChildren();
    }
  };
}
