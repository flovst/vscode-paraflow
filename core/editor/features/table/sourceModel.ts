import type { Text } from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";
import { editorFrontmatter } from "../../../markdown/frontmatter";
import {
  calloutBodyAllowsRange,
  calloutSourceIndex,
} from "../callout/sourceModel";

export interface TableRange {
  readonly from: number;
  readonly to: number;
}

export type TableAlignment = "default" | "left" | "center" | "right";

export interface MarkdownTableCell {
  readonly syntax: TableRange | null;
  readonly body: TableRange | null;
}

export interface MarkdownTableRow {
  readonly syntax: TableRange;
  readonly lineNumber: number;
  readonly header: boolean;
  readonly cells: readonly MarkdownTableCell[];
}

export interface MarkdownTable {
  readonly syntax: TableRange;
  readonly separator: TableRange;
  readonly alignments: readonly TableAlignment[];
  readonly rows: readonly MarkdownTableRow[];
  readonly editable: boolean;
}

export interface MarkdownTableModel {
  readonly source: Text;
  readonly tables: readonly MarkdownTable[];
}

function span(node: TableRange): TableRange {
  return { from: node.from, to: node.to };
}

function rowCells(source: Text, row: SyntaxNode): MarkdownTableCell[] {
  const children: SyntaxNode[] = [];
  for (let child = row.firstChild; child; child = child.nextSibling)
    children.push(child);
  const pipes = children.filter((node) => node.name === "TableDelimiter");
  const segments: TableRange[] = [];
  let from = row.from;
  for (const pipe of pipes) {
    segments.push({ from, to: pipe.from });
    from = pipe.to;
  }
  segments.push({ from, to: row.to });
  if (pipes.length) {
    const empty = (range: TableRange) =>
      /^[ \t]*$/.test(source.sliceString(range.from, range.to));
    if (empty(segments[segments.length - 1])) segments.pop();
    if (empty(segments[0])) segments.shift();
  }
  return segments.map((syntax) => {
    const node = children.find(
      (child) =>
        child.name === "TableCell" &&
        child.from >= syntax.from &&
        child.to <= syntax.to,
    );
    return {
      syntax,
      body: node ? span(node) : { from: syntax.to, to: syntax.to },
    };
  });
}

function alignments(source: Text, separator: SyntaxNode): TableAlignment[] {
  return source
    .sliceString(separator.from, separator.to)
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((part) => {
      const text = part.trim();
      return text.startsWith(":")
        ? text.endsWith(":")
          ? "center"
          : "left"
        : text.endsWith(":")
          ? "right"
          : "default";
    });
}

function editableOwner(source: Text, tree: Tree, node: SyntaxNode): boolean {
  let quoted = false;
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.name === "Blockquote") quoted = true;
    else if (
      !/^(?:Document|BulletList|OrderedList|ListItem)$/.test(parent.name)
    )
      return false;
  }
  return (
    !quoted || calloutBodyAllowsRange(calloutSourceIndex(source, tree), node)
  );
}

export function buildMarkdownTableModel(
  source: Text,
  tree: Tree,
  literalRanges: readonly TableRange[] = [],
): MarkdownTableModel {
  const tables: MarkdownTable[] = [];
  const metadata = editorFrontmatter({
    length: source.length,
    read: (from, to) => source.sliceString(from, to),
  });
  tree.iterate({
    enter(ref) {
      if (ref.name !== "Table") return;
      const node = ref.node;
      if (
        (metadata && node.from < metadata.to) ||
        literalRanges.some(
          (range) => range.from < node.to && range.to > node.from,
        )
      )
        return false;
      const separator = node.getChild("TableDelimiter")!;
      const columns = alignments(source, separator);
      const rows = [
        node.getChild("TableHeader")!,
        ...node.getChildren("TableRow"),
      ].map((row) => {
        const cells = rowCells(source, row);
        while (cells.length < columns.length)
          cells.push({ syntax: null, body: null });
        return {
          syntax: span(row),
          lineNumber: source.lineAt(row.from).number,
          header: row.name === "TableHeader",
          cells,
        };
      });
      tables.push({
        syntax: span(node),
        separator: span(separator),
        alignments: columns,
        rows,
        editable:
          editableOwner(source, tree, node) &&
          rows.every((row) => row.cells.length === columns.length),
      });
      return false;
    },
  });
  return { source, tables };
}

export function tableCellSource(
  model: MarkdownTableModel,
  table: number,
  row: number,
  column: number,
): string {
  const { body } = model.tables[table].rows[row].cells[column];
  return body ? model.source.sliceString(body.from, body.to) : "";
}
