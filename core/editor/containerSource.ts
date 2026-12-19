import type { Text } from "@codemirror/state";
import type { MarkdownNode, MarkdownTree } from "./markdownContext";

interface SourceRange {
  readonly from: number;
  readonly to: number;
}

export interface ContainerAncestor {
  readonly kind: "quote" | "list";
  readonly syntax: SourceRange;
  readonly prefix: SourceRange | null;
}

function span(node: SourceRange): SourceRange {
  return { from: node.from, to: node.to };
}

function columns(text: string): number {
  let column = 0;
  for (const character of text)
    column += character === "\t" ? 4 - (column % 4) : 1;
  return column;
}

export function partialTabExpansion(
  source: Text,
  lineFrom: number,
  partialTab: {
    readonly from: number;
    readonly residualColumns: number;
  } | null,
): { from: number; to: number; insert: string; bodyOffset: number } | null {
  if (!partialTab) return null;
  const from = partialTab.from;
  const width = 4 - (columns(source.sliceString(lineFrom, from)) % 4);
  return {
    from,
    to: from + 1,
    insert: " ".repeat(width),
    bodyOffset: width - partialTab.residualColumns,
  };
}

function pathFor(node: MarkdownNode): MarkdownNode[] {
  const path: MarkdownNode[] = [];
  for (let parent = node.parent; parent; parent = parent.parent)
    if (parent.name === "Blockquote" || parent.name === "ListItem")
      path.unshift(parent);
  return path;
}

const completeSources = new WeakMap<
  Text,
  WeakMap<MarkdownTree, ContainerSource>
>();

/** Coordinates do not admit an input owner. Bounded callers pass their last required line.to. */
export function createContainerSource(
  source: Text,
  tree: MarkdownTree,
  through: number = source.length,
) {
  if (through !== source.length)
    return buildContainerSource(source, tree, through);
  let sources = completeSources.get(source);
  if (!sources) completeSources.set(source, (sources = new WeakMap()));
  const cached = sources.get(tree);
  if (cached) return cached;
  const result = buildContainerSource(source, tree, through);
  sources.set(tree, result);
  return result;
}

function buildContainerSource(
  source: Text,
  tree: MarkdownTree,
  through: number,
) {
  const quoteLines = new Map<number, Map<number, SourceRange>>();
  const widths = new Map<number, number>();
  let markerLine = -1;
  let layer = 0;
  const visit = (node: MarkdownNode): void => {
    if (node.from > through) return;
    if (node.name === "Blockquote") quoteLines.set(node.from, new Map());
    if (node.name === "QuoteMark") {
      const line = source.lineAt(node.from);
      if (line.from !== markerLine) {
        markerLine = line.from;
        layer = 0;
      }
      // A mark inside a lazy Paragraph can name a written outer quote layer.
      const owner = pathFor(node).filter((part) => part.name === "Blockquote")[
        layer
      ];
      layer += 1;
      const separator = source.sliceString(
        node.to,
        Math.min(node.to + 1, line.to),
      );
      quoteLines.get(owner.from)!.set(line.from, {
        from: node.from,
        to: node.to + (/^[ \t]$/.test(separator) ? 1 : 0),
      });
    }
    for (
      let child = node.firstChild;
      child && child.from <= through;
      child = child.nextSibling
    )
      visit(child);
  };
  visit(tree.topNode);

  // A parser item can start inside a Tab included in the quote's source prefix.
  const listResidualColumns = (
    node: MarkdownNode,
    line: SourceRange,
    origin: number,
  ): number =>
    node.from < origin
      ? columns(source.sliceString(line.from, origin)) -
        columns(source.sliceString(line.from, node.from))
      : 0;

  const listIndentColumns = (
    node: MarkdownNode,
    line: SourceRange,
    origin: number,
  ): number => {
    const mark = node.getChild("ListMark")!;
    const whitespace = /^[ \t]*/.exec(source.sliceString(mark.to, line.to))![0];
    const markerColumn = columns(source.sliceString(line.from, mark.to));
    const padding =
      columns(source.sliceString(line.from, mark.to + whitespace.length)) -
      markerColumn;
    const empty = mark.to + whitespace.length === line.to;
    return (
      listResidualColumns(node, line, origin) +
      markerColumn -
      columns(source.sliceString(line.from, origin)) +
      (empty || padding > 4 ? 1 : padding)
    );
  };

  const listPrefix = (
    node: MarkdownNode,
    line: SourceRange,
    origin: number,
  ): SourceRange | null => {
    const mark = node.getChild("ListMark")!;
    if (source.lineAt(mark.from).from === line.from) {
      const whitespace = /^[ \t]*/.exec(
        source.sliceString(mark.to, line.to),
      )![0];
      return { from: origin, to: mark.to + whitespace.length };
    }
    if (!widths.has(node.from)) {
      const initial = source.lineAt(mark.from);
      let start = initial.from;
      for (const ancestor of pathFor(node)) {
        const prefix = prefixFor(ancestor, initial, start);
        if (prefix) start = prefix.to;
      }
      widths.set(node.from, listIndentColumns(node, initial, start));
    }
    let column = columns(source.sliceString(line.from, origin));
    const target = column + widths.get(node.from)!;
    let position = origin;
    const text = source.sliceString(origin, line.to);
    while (
      position < line.to &&
      column < target &&
      /[ \t]/.test(text[position - origin])
    ) {
      column += text[position - origin] === "\t" ? 4 - (column % 4) : 1;
      position += 1;
    }
    return position === origin ? null : { from: origin, to: position };
  };
  const prefixFor = (
    node: MarkdownNode,
    line: SourceRange,
    origin: number,
  ): SourceRange | null =>
    node.name === "Blockquote"
      ? (quoteLines.get(node.from)!.get(line.from) ?? null)
      : listPrefix(node, line, origin);

  const ancestors = (
    node: MarkdownNode,
    line: SourceRange,
  ): ContainerAncestor[] => {
    let origin = line.from;
    return pathFor(node).map((part) => {
      const prefix = prefixFor(part, line, origin);
      if (prefix) origin = prefix.to;
      return {
        kind: part.name === "Blockquote" ? "quote" : "list",
        syntax: span(part),
        prefix,
      };
    });
  };
  const listOriginPaths = new WeakMap<MarkdownNode, readonly MarkdownNode[]>();
  const listOriginPath = (node: MarkdownNode): readonly MarkdownNode[] => {
    const cached = listOriginPaths.get(node);
    if (cached) return cached;
    const initial = source.lineAt(node.from);
    const path = pathFor(node);
    const boundary = path.findLastIndex(
      (part) =>
        part.name === "Blockquote" ||
        source.lineAt(part.from).from === initial.from,
    );
    const originPath = path.slice(0, boundary + 1);
    listOriginPaths.set(node, originPath);
    return originPath;
  };
  const listOrigin = (node: MarkdownNode, line: SourceRange): number => {
    let origin = line.from;
    for (const part of listOriginPath(node)) {
      const prefix = prefixFor(part, line, origin);
      if (prefix) origin = prefix.to;
    }
    return origin;
  };
  const listWidth = (node: MarkdownNode): number => {
    const line = source.lineAt(node.from);
    const origin =
      ancestors(node, line).findLast((part) => part.prefix)?.prefix?.to ??
      line.from;
    return listIndentColumns(node, line, origin);
  };
  const contentColumn = (node: MarkdownNode, lineNumber: number): number => {
    const line = source.line(lineNumber);
    const actual = ancestors(node, line);
    let column = 0;
    pathFor(node).forEach((part, index) => {
      if (part.name === "ListItem") column += listWidth(part);
      else if (actual[index].prefix) {
        const prefix = actual[index].prefix!;
        // Initial quotes consume a literal space; continuation quotes also consume Tab.
        const initialTab =
          source.lineAt(part.from).number === lineNumber &&
          source.sliceString(prefix.to - 1, prefix.to) === "\t";
        column = columns(
          source.sliceString(line.from, prefix.to - (initialTab ? 1 : 0)),
        );
      }
    });
    return column;
  };
  const bodyLine = (
    node: MarkdownNode,
    lineNumber: number,
    indentColumns = 0,
    start?: number,
  ) => {
    const line = source.line(lineNumber);
    const origin =
      ancestors(node, line).findLast((part) => part.prefix)?.prefix?.to ??
      line.from;
    const target = contentColumn(node, lineNumber) + indentColumns;
    let from = start ?? origin;
    let column = columns(source.sliceString(line.from, from));
    while (
      from < line.to &&
      column < target &&
      /[ \t]/.test(source.sliceString(from, from + 1))
    ) {
      column +=
        source.sliceString(from, from + 1) === "\t" ? 4 - (column % 4) : 1;
      from += 1;
    }
    const tabFrom = from - 1;
    const before = columns(source.sliceString(line.from, tabFrom));
    return {
      from,
      partialTab:
        source.sliceString(tabFrom, from) === "\t" &&
        before < target &&
        column > target
          ? { from: tabFrom, residualColumns: column - target }
          : null,
    };
  };
  const continuationPrefix = (
    node: MarkdownNode,
    lineNumber: number,
    indentColumns = 0,
  ): string => {
    const line = source.line(lineNumber);
    const actual = ancestors(node, line);
    const initialLine = source.lineAt(node.from);
    const initial = ancestors(node, initialLine);
    let prefix = "";
    let offset = line.from;
    let initialOffset = initialLine.from;
    pathFor(node).forEach((part, index) => {
      const current = actual[index].prefix;
      const original = initial[index].prefix;
      if (part.name === "ListItem") {
        if (prefix.endsWith(">")) prefix += " ";
        prefix += " ".repeat(listWidth(part));
      } else {
        prefix += current
          ? source.sliceString(offset, current.to)
          : source.sliceString(initialOffset, original!.to);
      }
      if (current) offset = current.to;
      if (original) initialOffset = original.to;
    });
    if (prefix.endsWith(">")) prefix += " ";
    return prefix + " ".repeat(indentColumns);
  };
  return {
    ancestors,
    listOrigin,
    listResidualColumns,
    listIndentColumns,
    contentColumn,
    bodyLine,
    continuationPrefix,
    quotePrefixes: (node: MarkdownNode): readonly SourceRange[] => [
      ...quoteLines.get(node.from)!.values(),
    ],
  };
}

export type ContainerSource = ReturnType<typeof buildContainerSource>;
