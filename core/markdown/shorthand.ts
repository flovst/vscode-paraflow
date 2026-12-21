import type { Text } from "@codemirror/state";
import { documentText } from "./documentText";
import type { MarkdownTree, MarkdownNode } from "../editor/markdownContext";
import { decodeString } from "micromark-util-decode-string";
import { editorFrontmatter } from "./frontmatter";
import { inlineHtmlElementRanges } from "./inlineHtml";
import { parseWikiLinks } from "../preview/wikiLinks";
import { calloutQuoteHeader } from "../editor/features/callout/sourceModel";

export interface ShorthandRange {
  from: number;
  to: number;
  kind: "subscript" | "superscript" | "strikethrough" | "highlight";
  body: { from: number; to: number };
  markers: readonly { from: number; to: number }[];
}

const shorthandKinds = new Map<string, ShorthandRange["kind"]>([
  ["Subscript", "subscript"],
  ["Superscript", "superscript"],
  ["Strikethrough", "strikethrough"],
  ["TildeChainStrikethrough", "strikethrough"],
  ["Highlight", "highlight"],
]);

const scriptStyles = {
  ".paraflow-live-subscript": {
    fontSize: "0.8em",
    verticalAlign: "sub",
    lineHeight: "0",
    whiteSpace: "break-spaces",
    tabSize: "4",
  },
  ".paraflow-live-superscript": {
    fontSize: "0.8em",
    verticalAlign: "super",
    lineHeight: "0",
    whiteSpace: "break-spaces",
    tabSize: "4",
  },
} as const;

const highlightBackground =
  "var(--paraflow-highlight-background, color-mix(in srgb, #f9c84b 42%, transparent))";
export const SHORTHAND_STYLES = {
  ...scriptStyles,
  ".paraflow-live-highlight": {
    backgroundColor: highlightBackground,
    color: "inherit",
  },
} as const;
export const SHORTHAND_CSS = Object.entries(scriptStyles)
  .map(
    ([selector, style]) =>
      `${selector} { font-size: ${style.fontSize}; vertical-align: ${style.verticalAlign}; line-height: ${style.lineHeight}; white-space: ${style.whiteSpace}; tab-size: ${style.tabSize}; }`,
  )
  .concat(`mark { background-color: ${highlightBackground}; color: inherit; }`)
  .join("\n");

export function shorthandBody(source: string): string {
  return source.replace(/\\([^\r\n])/gu, "$1");
}

interface ShorthandIndex {
  ranges: readonly ShorthandRange[];
  starts: ReadonlyMap<number, ShorthandRange>;
}

const indices = new WeakMap<Text, WeakMap<MarkdownTree, ShorthandIndex>>();

function shorthandIndex(source: Text, tree: MarkdownTree): ShorthandIndex {
  let trees = indices.get(source);
  if (!trees) indices.set(source, (trees = new WeakMap()));
  let index = trees.get(tree);
  if (!index) {
    const ranges = discoverShorthand(source, tree);
    index = {
      ranges,
      starts: new Map(ranges.map((range) => [range.from, range])),
    };
    trees.set(tree, index);
  }
  return index;
}

export function shorthandRanges(
  source: Text,
  tree: MarkdownTree,
): readonly ShorthandRange[] {
  return shorthandIndex(source, tree).ranges;
}

export function shorthandRangeAt(
  source: Text,
  tree: MarkdownTree,
  from: number,
  to: number,
): ShorthandRange | undefined {
  const range = shorthandIndex(source, tree).starts.get(from);
  return range?.to === to ? range : undefined;
}

/** Discover source ranges shared by the editor and Reading projections. */
function discoverShorthand(
  source: Text,
  tree: MarkdownTree,
): readonly ShorthandRange[] {
  const text = documentText(source);
  if (!/[~^]|==/.test(text)) return [];
  const metadata = editorFrontmatter({
    length: source.length,
    read: (from, to) => source.sliceString(from, to),
  });
  const hasHighlight = text.includes("==");
  const html = inlineHtmlElementRanges(tree.topNode, text);
  const wiki = parseWikiLinks(decodeString(text), { decodeEscapes: false });
  let decodedThrough = 0,
    decodedLength = 0;
  const ranges: ShorthandRange[] = [];
  const visit = (
    node: MarkdownNode,
    allowScripts: boolean,
    reservedThrough = 0,
  ): void => {
    if (
      /^(?:InlineCode|FencedCode|CodeBlock|HTMLBlock|HTMLTag|MathInline|MathBlock|Image|Link|URL|Autolink|LinkReference|FootnoteReference)$/.test(
        node.name,
      )
    )
      return;
    if (node.name === "FootnoteDefinition") allowScripts = false;
    if (allowScripts && node.name === "Blockquote") {
      const callout = calloutQuoteHeader(source, node);
      if (callout) {
        allowScripts = callout.header !== null;
        reservedThrough = Math.max(reservedThrough, callout.headerLine.to);
      }
    }
    const kind =
      (allowScripts && node.from >= reservedThrough) ||
      node.name === "Highlight"
        ? shorthandKinds.get(node.name)
        : undefined;
    if (kind) {
      if (
        kind !== "strikethrough" &&
        /[\r\n]/.test(text.slice(node.from, node.to))
      )
        return;
      if (
        html.some(
          (range) =>
            range.from < node.to &&
            node.from < range.to &&
            (kind !== "highlight" ||
              range.from < node.from ||
              node.to < range.to),
        )
      )
        return;
      if (wiki.length) {
        // Decode the gap in source order, or the overlap for a nested owner.
        const decodedFrom =
          decodedLength +
          (node.from >= decodedThrough
            ? decodeString(text.slice(decodedThrough, node.from)).length
            : -decodeString(text.slice(node.from, decodedThrough)).length);
        const decodedTo =
          decodedFrom + decodeString(text.slice(node.from, node.to)).length;
        decodedThrough = node.to;
        decodedLength = decodedTo;
        if (
          wiki.some((token) => token.from < decodedTo && decodedFrom < token.to)
        )
          return;
      }
      const marks = node.getChildren(
        kind === "strikethrough" ? "StrikethroughMark" : `${node.name}Mark`,
      );
      const body = { from: marks[0]!.to, to: marks.at(-1)!.from };
      const escapes =
        kind === "subscript" || kind === "superscript"
          ? node
              .getChildren("Escape")
              .map((escape) => ({ from: escape.from, to: escape.from + 1 }))
          : [];
      ranges.push({
        from: node.from,
        to: node.to,
        kind,
        body,
        markers: [...marks.map(({ from, to }) => ({ from, to })), ...escapes],
      });
      if (!hasHighlight || kind === "subscript" || kind === "superscript")
        return;
    }
    for (let child = node.firstChild; child; child = child.nextSibling)
      visit(
        child,
        allowScripts && (!kind || kind === "highlight"),
        reservedThrough,
      );
  };
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    if (metadata && node.from < metadata.to) continue;
    if (
      node.name === "Paragraph" &&
      /^#{1,6}\t/.test(text.slice(node.from, node.to))
    )
      continue;
    const allowScripts =
      /^(?:Paragraph|ATXHeading[1-6]|SetextHeading[12]|BulletList|OrderedList|Blockquote|Table)$/.test(
        node.name,
      );
    if (allowScripts || hasHighlight) visit(node, allowScripts);
  }
  return ranges;
}
