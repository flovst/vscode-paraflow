export type MermaidPreviewRenderer = (
  source: string,
  dark: boolean,
) => Promise<string | null>;

export const isMermaidLanguage = (language: string | undefined) =>
  language?.toLowerCase() === "mermaid";

export async function createMermaidImage(
  document: Document,
  render: MermaidPreviewRenderer,
  source: string,
): Promise<HTMLImageElement | null> {
  const window = document.defaultView!;
  const scheme = window.getComputedStyle(
    document.documentElement!,
  )!.colorScheme;
  const dark =
    scheme === "dark" ||
    (scheme !== "light" &&
      window.matchMedia("(prefers-color-scheme: dark)")!.matches);
  const uri = await render(source, dark);
  if (!uri) return null;
  const image = document.createElement("img");
  image.alt = "Mermaid";
  image.src = uri;
  return image;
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
