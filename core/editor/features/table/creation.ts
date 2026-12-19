import type { Text } from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";
import { editorFrontmatter } from "../../../markdown/frontmatter";
import { createContainerSource } from "../../containerSource";
import {
  calloutBodyAllowsRange,
  calloutSourceIndex,
} from "../callout/sourceModel";
import { markdownTableRowSource } from "./serialization";
import { requireTableSize } from "./resize";

export function planTableCreation(
  source: Text,
  tree: Tree,
  position: number,
  columns: number,
  bodyRows: number,
) {
  requireTableSize(columns, bodyRows);
  const metadata = editorFrontmatter({
    length: source.length,
    read: (from, to) => source.sliceString(from, to),
  });
  if (metadata && position <= metadata.to) return null;
  let node: SyntaxNode = tree.resolveInner(
    position,
    position === source.length ? -1 : 1,
  );
  let block: SyntaxNode | null = null;
  for (
    let current: SyntaxNode | null = node;
    current;
    current = current.parent
  ) {
    if (current.name === "Table") {
      block = current;
      break;
    }
    if (
      /^(?:Paragraph|ATXHeading[1-6]|SetextHeading[12]|HorizontalRule|FencedCode|CodeBlock|MathBlock)$/.test(
        current.name,
      )
    )
      block ??= current;
  }
  if (!block) {
    const line = source.lineAt(position);
    if (node.name !== "Document" || line.text.trim()) return null;
    const start = line.from > 0 ? "\n" : "";
    const end = line.to < source.length ? "\n" : "";
    return {
      change: {
        from: line.from,
        to: line.to,
        insert: start + markdownTableSource(columns, bodyRows) + end,
      },
      tableFrom: line.from + start.length,
    };
  }
  if (block.name === "FencedCode" && block.getChildren("CodeMark").length < 2)
    return null;
  for (let parent = block.parent; parent; parent = parent.parent) {
    if (
      !/^(?:Document|Blockquote|BulletList|OrderedList|ListItem)$/.test(
        parent.name,
      )
    )
      return null;
  }
  if (!calloutBodyAllowsRange(calloutSourceIndex(source, tree), block))
    return null;
  node = block;
  const line = source.lineAt(node.to);
  const prefix = createContainerSource(source, tree).continuationPrefix(
    node,
    line.number,
  );
  const start = `\n${prefix}\n${prefix}`;
  return {
    change: {
      from: line.to,
      to: line.to,
      insert:
        start + markdownTableSource(columns, bodyRows, prefix) + `\n${prefix}`,
    },
    tableFrom: line.to + start.length,
  };
}

export function markdownTableSource(
  columns: number,
  bodyRows: number,
  continuationPrefix = "",
): string {
  const empty = markdownTableRowSource(Array<string>(columns).fill(""));
  const separator = markdownTableRowSource(Array<string>(columns).fill("---"));
  return [empty, separator, ...Array<string>(bodyRows).fill(empty)].join(
    `\n${continuationPrefix}`,
  );
}
