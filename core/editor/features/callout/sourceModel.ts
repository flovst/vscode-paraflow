import type { Text } from "@codemirror/state";
import { documentText } from "../../../markdown/documentText";
import { createContainerSource } from "../../containerSource";
import type { MarkdownNode, MarkdownTree } from "../../markdownContext";
import { editorFrontmatter } from "../../../markdown/frontmatter";
import {
  calloutCandidate,
  calloutHeaderPattern,
} from "../../../markdown/calloutHeader";

export interface CalloutRange {
  readonly from: number;
  readonly to: number;
}

export interface CalloutHeader {
  readonly syntax: CalloutRange;
  readonly type: CalloutRange;
  readonly rawType: string;
  readonly metadata: CalloutRange | null;
  readonly fold: CalloutRange | null;
  readonly separator: CalloutRange;
  readonly title: CalloutRange;
}

export interface CalloutSource {
  readonly syntax: CalloutRange;
  readonly parent: number | null;
  readonly depth: number;
  readonly headerLine: CalloutRange;
  readonly prefix: CalloutRange;
  readonly header: CalloutHeader | null;
}

export interface CalloutSourceIndex {
  readonly source: Text;
  readonly tree: MarkdownTree;
  readonly callouts: readonly CalloutSource[];
}

const indices = new WeakMap<Text, WeakMap<MarkdownTree, CalloutSourceIndex>>();

export function calloutSourceIndex(
  source: Text,
  tree: MarkdownTree,
): CalloutSourceIndex {
  let trees = indices.get(source);
  if (!trees) indices.set(source, (trees = new WeakMap()));
  let index = trees.get(tree);
  if (!index) {
    index = documentText(source).includes("[!")
      ? buildCalloutSourceIndex(source, tree)
      : { source, tree, callouts: [] };
    trees.set(tree, index);
  }
  return index;
}

export function calloutForQuote(
  index: CalloutSourceIndex,
  quoteFrom: number,
): CalloutSource | null {
  let low = 0;
  let high = index.callouts.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const candidate = index.callouts[middle];
    if (candidate.syntax.from === quoteFrom) return candidate;
    if (candidate.syntax.from < quoteFrom) low = middle + 1;
    else high = middle;
  }
  return null;
}

export function calloutBodyAllowsRange(
  index: CalloutSourceIndex,
  range: CalloutRange,
): boolean {
  return !index.callouts.some((callout) => {
    const reserved = callout.header ? callout.headerLine : callout.syntax;
    if (range.from !== range.to)
      return range.from < reserved.to && reserved.from < range.to;
    return (
      reserved.from <= range.from &&
      (range.from < reserved.to ||
        (range.from === reserved.to &&
          (callout.header !== null ||
            index.source.lineAt(reserved.to).to === reserved.to)))
    );
  });
}

function span(range: CalloutRange): CalloutRange {
  return { from: range.from, to: range.to };
}

function headerAt(
  source: Text,
  from: number,
  to: number,
): CalloutHeader | null {
  const text = source.sliceString(from, to);
  const match = calloutHeaderPattern.exec(text);
  if (!match) return null;
  const type = { from: from + 2, to: from + 2 + match[1].length };
  const syntax = { from, to: from + match[0].length };
  const separator = {
    from: syntax.to,
    to: syntax.to + /^[ \t]*/.exec(text.slice(match[0].length))![0].length,
  };
  return {
    syntax,
    type,
    rawType: match[1],
    metadata: match[2]
      ? { from: type.to, to: type.to + match[2].length }
      : null,
    fold: match[3] ? { from: syntax.to - 1, to: syntax.to } : null,
    separator,
    title: { from: separator.to, to },
  };
}

function firstQuoteContent(quote: MarkdownNode) {
  let content = quote.firstChild;
  while (content?.name === "QuoteMark") content = content.nextSibling;
  return content;
}

/** Classifies only the quote's first physical row; callers own traversal admission. */
export function calloutQuoteHeader(
  source: Text,
  quote: MarkdownNode,
): Pick<CalloutSource, "headerLine" | "prefix" | "header"> | null {
  const content = firstQuoteContent(quote);
  const line = source.lineAt(quote.from);
  if (
    !content ||
    !/^(?:Paragraph|SetextHeading[12])$/.test(content.name) ||
    content.from < line.from ||
    content.from > line.to ||
    !calloutCandidate.test(source.sliceString(content.from, line.to))
  )
    return null;
  return {
    headerLine: span(line),
    prefix: { from: line.from, to: content.from },
    header: headerAt(source, content.from, line.to),
  };
}

export function buildCalloutSourceIndex(
  source: Text,
  tree: MarkdownTree,
): CalloutSourceIndex {
  const containers = createContainerSource(source, tree);
  const metadata = editorFrontmatter({
    length: source.length,
    read: (from, to) => source.sliceString(from, to),
  });
  const callouts: CalloutSource[] = [];
  const visit = (node: MarkdownNode, parent: number | null): void => {
    if (
      !/^(?:Document|Blockquote|BulletList|OrderedList|ListItem|Task)$/.test(
        node.name,
      ) ||
      (node.name !== "Document" && metadata && node.from < metadata.to)
    )
      return;
    let nestedParent = parent;
    if (node.name === "Blockquote") {
      const classified = calloutQuoteHeader(source, node);
      if (classified) {
        const ancestors = containers.ancestors(
          firstQuoteContent(node)!,
          classified.headerLine,
        );
        nestedParent = callouts.length;
        callouts.push({
          syntax: span(node),
          parent,
          depth: ancestors.filter((part) => part.kind === "quote").length,
          ...classified,
        });
      }
    }
    // An opaque outer Callout still contains independently targetable quotes.
    for (let child = node.firstChild; child; child = child.nextSibling)
      visit(child, nestedParent);
  };
  visit(tree.topNode, null);
  return { source, tree, callouts };
}

export function calloutAt(
  index: CalloutSourceIndex,
  position: number,
): number | null {
  let target: number | null = null;
  index.callouts.forEach((candidate, callout) => {
    const { from, to } = candidate.syntax;
    if (
      position < from ||
      position > to ||
      (position === to && index.source.lineAt(to).to !== to)
    )
      return;
    if (target !== null) {
      const current = index.callouts[target];
      if (current.syntax.from === position && to === position) return;
      if (
        !(from === position && current.syntax.to === position) &&
        candidate.depth <= current.depth
      )
        return;
    }
    target = callout;
  });
  return target;
}
