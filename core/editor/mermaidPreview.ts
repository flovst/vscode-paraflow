export const diagramLabels = { mermaid: "Mermaid", graphviz: "Graphviz", echarts: "ECharts", abc: "ABC" };
export type DiagramKind = keyof typeof diagramLabels;
export type DiagramRenderer = (source: string, dark: boolean, kind: DiagramKind) => Promise<string | null>;

export function diagramKind(language: string | undefined): DiagramKind | undefined {
  const id = language?.trim().toLowerCase();
  if (id === "dot") return "graphviz";
  if (id && Object.hasOwn(diagramLabels, id)) return id as DiagramKind;
}

const repaint = new WeakMap<HTMLElement, () => void>();
const observing = new WeakSet<Document>();

function darkTheme(doc: Document) {
  const scheme = doc.documentElement.dataset.paraflowColorScheme;
  if (scheme) return scheme === "dark";
  const classes = doc.body.classList;
  return classes.contains("vscode-dark") || classes.contains("vscode-high-contrast");
}

/** Share one theme observer per Webview. Removed widgets are weakly held. */
export function paintDiagram(
  output: HTMLElement,
  render: DiagramRenderer,
  kind: DiagramKind,
  source: string,
  update: (image: HTMLImageElement | null) => void,
) {
  output.dataset.diagram = kind;
  const doc = output.ownerDocument;
  if (!observing.has(doc)) {
    let dark = darkTheme(doc);
    const observer = new doc.defaultView!.MutationObserver(() => {
      if (dark === darkTheme(doc)) return;
      dark = !dark;
      for (const node of doc.querySelectorAll<HTMLElement>(".paraflow-mermaid-preview"))
        repaint.get(node)?.();
    });
    observer.observe(doc.body, { attributeFilter: ["class"] });
    observer.observe(doc.documentElement, { attributeFilter: ["data-paraflow-color-scheme"] });
    observing.add(doc);
  }
  const draw = async () => {
    const dark = darkTheme(doc);
    const uri = await render(source, dark, kind).catch(() => null);
    if (repaint.get(output) !== draw || !output.isConnected || dark !== darkTheme(doc)) return;
    if (!uri) return update(null);
    const image = doc.createElement("img");
    image.alt = diagramLabels[kind];
    image.src = uri;
    update(image);
  };
  repaint.set(output, draw);
  void draw();
  return () => repaint.delete(output);
}

export const MERMAID_PREVIEW_CSS = `
.paraflow-mermaid-preview {
  display: block;
  box-sizing: border-box;
  max-width: 100%;
  text-align: center;
}
.paraflow-mermaid-preview img {
  max-width: 100%;
  height: auto;
  vertical-align: middle;
}
`;
