import type { Text } from "@codemirror/state";
import type { MarkdownNode, MarkdownTree } from "../editor/markdownContext";
import { editorFrontmatter } from "./frontmatter";
import { inlineHtmlElementRanges } from "./inlineHtml";
import { parseWikiLinks } from "../preview/wikiLinks";
import { documentText } from "./documentText";

export const FIXED_TAB_CLASS = "paraflow-fixed-tab";
export const FIXED_TAB_STYLE = {
  display: "var(--paraflow-body-tab-display, inline-block)",
  whiteSpace: "pre",
  tabSize: "var(--paraflow-body-tab-size, 8)",
} as const;
export const FIXED_TAB_CSS = `.${FIXED_TAB_CLASS} { display: ${FIXED_TAB_STYLE.display}; white-space: ${FIXED_TAB_STYLE.whiteSpace}; tab-size: ${FIXED_TAB_STYLE.tabSize}; }`;

type TabRanges = readonly { from: number; to: number }[];
const cachedTabs = new WeakMap<Text, { tree: MarkdownTree; ranges: TabRanges }>();

export function fixedTabRanges(
  source: Text,
  tree: MarkdownTree,
): TabRanges {
  const cached = cachedTabs.get(source);
  if (cached?.tree === tree) return cached.ranges;
  const ranges = scanBodyTabs(source, tree);
  cachedTabs.set(source, { tree, ranges });
  return ranges;
}

/** Source-backed tabs only; structure and other inline owners retain their geometry. */
function scanBodyTabs(source: Text, tree: MarkdownTree): TabRanges {
  const text = documentText(source);
  if (!text.includes("\t")) return [];
  const metadata = editorFrontmatter({
    length: source.length,
    read: (from, to) => source.sliceString(from, to),
  });
  const excluded = [
    ...inlineHtmlElementRanges(tree.topNode, text),
    ...parseWikiLinks(text),
    ...(metadata ? [metadata] : []),
  ];
  const bodies: MarkdownNode[] = [];
  const prefixes = new Map<number, number>();
  tree.iterate({
    enter(node) {
      if (/^(?:Paragraph|Task|ATXHeading[1-6]|SetextHeading[12])$/.test(node.name))
        bodies.push(node.node);
      if (node.name === "QuoteMark" || node.name === "TaskMarker")
        prefixes.set(source.lineAt(node.from).from, node.to);
      if (
        /^(?:InlineCode|FencedCode|CodeBlock|HTMLBlock|HTMLTag|MathInline|MathBlock|Subscript|Superscript|Image|URL|LinkTitle|Autolink|LinkReference|FootnoteReference)$/.test(
          node.name,
        )
      ) {
        excluded.push({ from: node.from, to: node.to });
        return false;
      }
    },
  });
  const ranges: { from: number; to: number }[] = [];
  for (const node of bodies) {
    // Lezer requires a space after '#'; remark also accepts a Tab separator.
    if (
      node.name === "Paragraph" &&
      /^#{1,6}\t/.test(text.slice(node.from, node.to))
    )
      continue;
    let from = node.from,
      to = node.to;
    if (node.name.startsWith("ATX")) {
      const marks = node.getChildren("HeaderMark");
      from = marks[0]!.to;
      if (marks.length > 1) to = marks.at(-1)!.from;
    }
    if (node.name.startsWith("Setext")) to = node.getChild("HeaderMark")!.from;
    for (
      let row = source.lineAt(from).number;
      row <= source.lineAt(to).number;
      row++
    ) {
      const line = source.line(row);
      let start = Math.max(from, prefixes.get(line.from) ?? line.from);
      const end = Math.min(to, line.to);
      // Leading whitespace may be a container prefix. Trailing tabs are text.
      while (start < end && /\s/.test(text[start]!)) start++;
      for (let position = start; position < end; position++) {
        if (
          text[position] === "\t" &&
          !excluded.some(
            (range) => range.from <= position && position < range.to,
          )
        )
          ranges.push({ from: position, to: position + 1 });
      }
    }
  }
  return ranges;
}
