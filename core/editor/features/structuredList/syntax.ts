import type { Text } from "@codemirror/state";
import type { MarkdownNode, MarkdownTree } from "../../markdownContext";
import {
  createContainerSource,
  type ContainerSource,
} from "../../containerSource";
import type { ListPrefix, SourceRange } from "./model";
import { parseMarkerPrefix } from "./prefix";
import { calloutQuoteHeader } from "../callout/sourceModel";

export interface ListSyntaxItem {
  readonly node: MarkdownNode;
  readonly parent: number | null;
  readonly prefix: ListPrefix;
  readonly lineNumber: number;
  readonly syntaxIndentColumns: number;
}

export function isListNode(node: MarkdownNode): boolean {
  return node.name === "BulletList" || node.name === "OrderedList";
}

export interface ExternalSyntaxIndex {
  readonly entries: readonly { range: SourceRange; order: number }[];
  readonly maxTo: readonly number[];
}

export function indexExternalSyntax(
  ranges: readonly SourceRange[],
): ExternalSyntaxIndex {
  const entries = ranges
    .map((range, order) => ({ range, order }))
    .sort((left, right) => left.range.from - right.range.from);
  const maxTo: number[] = [];
  let through = -1;
  for (const entry of entries) {
    through = Math.max(through, entry.range.to);
    maxTo.push(through);
  }
  return { entries, maxTo };
}

export function externalRangesAt(
  index: ExternalSyntaxIndex,
  span: SourceRange,
): SourceRange[] {
  let low = 0;
  let high = index.entries.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (index.maxTo[middle] < span.from) low = middle + 1;
    else high = middle;
  }
  const matches: Array<{ range: SourceRange; order: number }> = [];
  for (
    let offset = low;
    offset < index.entries.length &&
    index.entries[offset].range.from <= span.to;
    offset += 1
  ) {
    const entry = index.entries[offset];
    if (entry.range.to >= span.from) matches.push(entry);
  }
  return matches
    .sort((left, right) => left.order - right.order)
    .map((entry) => entry.range);
}

/** External owner endpoints include their physical line-end caret. */
export function externalOwnsLine(
  excluded: ExternalSyntaxIndex,
  line: SourceRange,
): boolean {
  let low = 0;
  let high = excluded.entries.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (excluded.maxTo[middle] < line.from) low = middle + 1;
    else high = middle;
  }
  return (
    low < excluded.entries.length && excluded.entries[low].range.from <= line.to
  );
}

export function externalOwnsMarker(
  excluded: ExternalSyntaxIndex,
  marker: SourceRange,
): boolean {
  return (
    externalRangesAt(excluded, { from: marker.from, to: marker.to - 1 })
      .length > 0
  );
}

export function listSyntaxItems(
  source: Text,
  tree: MarkdownTree,
  excluded: ExternalSyntaxIndex,
  containers?: ContainerSource,
  through: number = source.length,
): ListSyntaxItem[] {
  const sourceFacts =
    containers ?? createContainerSource(source, tree, through);
  const items: ListSyntaxItem[] = [];
  const visit = (node: MarkdownNode, parent: number | null): void => {
    if (node.from > through) return;
    if (node.name === "Blockquote") {
      const callout = calloutQuoteHeader(source, node);
      if (callout && !callout.header) return;
    } else if (node.name === "ListItem") {
      const line = source.lineAt(node.from);
      if (externalOwnsMarker(excluded, node.getChild("ListMark")!)) return;
      const origin = sourceFacts.listOrigin(node, line);
      const text = source.sliceString(origin, line.to);
      const task = node.getChild("Task")?.getChild("TaskMarker");
      const prefix = parseMarkerPrefix(
        text,
        origin,
        task && task.to <= line.to ? task : undefined,
      );
      if (!prefix) return;
      const index = items.length;
      items.push({
        node,
        parent,
        prefix,
        lineNumber: line.number,
        syntaxIndentColumns: sourceFacts.listIndentColumns(node, line, origin),
      });
      parent = index;
    } else if (node.name !== "Document" && !isListNode(node)) {
      return;
    }
    for (
      let child = node.firstChild;
      child && child.from <= through;
      child = child.nextSibling
    )
      visit(child, parent);
  };
  visit(tree.topNode, null);
  return items;
}
