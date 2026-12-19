import type { EditorState } from "@codemirror/state";
import { createMathMarkdownSupport } from "../../markdown/mathGrammar";
import { editorContentOptions } from "../contentOptions";
import { documentFrontmatter } from "../markdownContext";

type MarkdownPasteSurface = "source" | "live";
const plainTextFormats = ["text/plain", "text/markdown", "text/html"];
const markdownFormats = ["text/markdown", "text/plain", "text/html"];
const parser = createMathMarkdownSupport().language.parser;

export function readPastedMarkdown(
  state: EditorState,
  data: DataTransfer,
  surface?: MarkdownPasteSurface,
): string | undefined {
  const options = state.facet(editorContentOptions);
  const pasteMode =
    surface === "source"
      ? options.sourcePasteMode
      : surface === "live"
        ? options.livePreviewPasteMode
        : "exact";
  const formats = pasteMode === "smart" ? markdownFormats : plainTextFormats;
  const type = formats.find((candidate) => data.types.includes(candidate));
  if (!type) return undefined;

  // The note session retains the file's original line separator independently.
  const text = data.getData(type).replace(/\r\n?/g, "\n");
  if (
    pasteMode !== "smart" ||
    !options.pasteCloseCodeFences ||
    type === "text/html"
  )
    return text;
  return closePastedCodeFence(state, text);
}

function closePastedCodeFence(state: EditorState, text: string): string {
  if (state.selection.ranges.length !== 1 || !/(?:`{3,}|~{3,})/.test(text))
    return text;

  const { from } = state.selection.main;
  const frontmatter = documentFrontmatter(state.doc);
  if (frontmatter && from < frontmatter.to) return text;
  const source = state.doc.toString();
  const original = parser.parse(
    from === source.length ? source + "\nX" : source,
  );
  for (let node = original.resolve(from, 1); node.parent; node = node.parent) {
    if (
      node.from < from &&
      /^(?:FencedCode|CodeBlock|HTMLBlock|MathBlock)$/.test(node.name)
    )
      return text;
  }

  // Examine the insertion without borrowing a closing fence from the document suffix.
  const pasted = source.slice(0, from) + text;
  const lastContent = pasted.trimEnd().length;
  let closingFence = "";
  parser.parse(pasted).iterate({
    enter({ name, to, node }) {
      if (to < lastContent || name !== "FencedCode") return;
      const [opening, closing] = node.getChildren("CodeMark");
      if (!opening || closing || opening.from < from) return;
      const lineStart = pasted.lastIndexOf("\n", opening.from - 1) + 1;
      let prefix = pasted.slice(lineStart, opening.from);
      // A list marker becomes indentation on continuation lines. Quote markers stay literal.
      for (let parent = node.parent; parent; parent = parent.parent) {
        const marker =
          parent.name === "ListItem" && parent.getChild("ListMark");
        if (!marker || marker.from < lineStart || marker.to > opening.from)
          continue;
        const start = marker.from - lineStart;
        const end = marker.to - lineStart;
        prefix =
          prefix.slice(0, start) + " ".repeat(end - start) + prefix.slice(end);
      }
      closingFence = prefix + pasted.slice(opening.from, opening.to);
      return false;
    },
  });

  return closingFence
    ? `${text}${text.endsWith("\n") ? "" : "\n"}${closingFence}\n`
    : text;
}
