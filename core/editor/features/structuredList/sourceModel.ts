import { createContainerSource } from "../../containerSource";
import type { Text } from "@codemirror/state";
import type { MarkdownNode, MarkdownTree } from "../../markdownContext";
import type {
  ListBodyRow,
  ListContainerLine,
  ListGroup,
  ListItem,
  ListModel,
  ListOpaqueLeaf,
  SourceRange,
} from "./model";
import {
  externalOwnsLine,
  externalOwnsMarker,
  externalRangesAt,
  indexExternalSyntax,
  isListNode,
  listSyntaxItems,
  type ListSyntaxItem,
} from "./syntax";
import { markdownColumns } from "./prefix";

function structuralIndentLength(
  text: string,
  columns: number,
  initialColumn: number,
): number {
  let column = initialColumn;
  let offset = 0;
  while (
    offset < text.length &&
    column < initialColumn + columns &&
    /[ \t]/.test(text[offset])
  ) {
    column += text[offset] === "\t" ? 4 - (column % 4) : 1;
    offset += 1;
  }
  return offset;
}

function isEmptyMarkerCodeLeaf(
  source: Text,
  item: ListSyntaxItem,
  child: MarkdownNode,
): boolean {
  if (child.name !== "CodeBlock") return false;
  if (child.from === child.to) return true;
  const line = source.line(item.lineNumber);
  return (
    child.from >= line.from &&
    child.to <= line.to &&
    /^ +$/.test(source.sliceString(item.prefix.outerMarker.to, line.to))
  );
}

function containerReader(
  source: Text,
  tree: MarkdownTree,
  items: readonly ListItem[],
  facts?: readonly ListSyntaxItem[],
) {
  const nodes = new Map<number, MarkdownNode>();
  return (item: number, lineNumber: number): ListContainerLine => {
    const physical = source.line(lineNumber);
    const line = { from: physical.from, to: physical.to };
    if (!items[item].containerPath.length)
      return { item, line, origin: line.from, ancestors: [] };
    // Reused items keep only ranges. Resolve their owners in the current tree
    // lazily so the new model never holds onto a previous document or reader.
    let node = facts?.[item].node ?? nodes.get(item);
    if (!node) {
      node = tree.resolveInner(items[item].syntax.from, 1);
      while (node.name !== "ListItem") node = node.parent!;
      nodes.set(item, node);
    }
    const containers = createContainerSource(source, tree);
    return {
      item,
      line,
      origin: containers.listOrigin(node, line),
      ancestors: containers.ancestors(node, line),
    };
  };
}

/** The caller supplies a complete tree and external ranges with inclusive caret ends. */
export function buildListModel(
  source: Text,
  tree: MarkdownTree,
  excluded: readonly SourceRange[] = [],
): ListModel {
  const external = indexExternalSyntax(excluded);
  const containers = createContainerSource(source, tree);
  const facts = listSyntaxItems(source, tree, external, containers);
  const paths = facts.map((fact) =>
    containers
      .ancestors(fact.node, source.line(fact.lineNumber))
      .map(({ kind, syntax }) => ({ kind, syntax })),
  );
  const scopeKeys = paths.map((path, index) => {
    const lineFrom = source.line(facts[index].lineNumber).from;
    const boundary = path.findLastIndex(
      (part) =>
        part.kind === "quote" ||
        source.lineAt(part.syntax.from).from === lineFrom,
    );
    return path
      .slice(0, boundary + 1)
      .map((part) => part.kind + ":" + part.syntax.from)
      .join("/");
  });
  const opaqueScopes: SourceRange[] = [...excluded];
  const opaqueQuotes: SourceRange[] = [];
  for (const owner of facts) {
    for (let child = owner.node.firstChild; child; child = child.nextSibling) {
      if (isEmptyMarkerCodeLeaf(source, owner, child)) continue;
      if (child.name === "Blockquote") opaqueQuotes.push(child);
      else if (
        child.name !== "ListMark" &&
        child.name !== "QuoteMark" &&
        child.name !== "Paragraph" &&
        child.name !== "Task" &&
        !isListNode(child)
      )
        opaqueScopes.push(child);
    }
  }
  const opaqueIndex = indexExternalSyntax(opaqueScopes);
  const quoteIndex = indexExternalSyntax(opaqueQuotes);
  const breaksByPath = new Map<string, Array<{ from: number; to: number }>>();
  const breaksFor = (index: number): Array<{ from: number; to: number }> => {
    const key = scopeKeys[index];
    const cached = breaksByPath.get(key);
    if (cached) return cached;
    const fact = facts[index];
    const quote = paths[index].findLast((part) => part.kind === "quote");
    const from = quote ? source.lineAt(quote.syntax.from).number : 1;
    const to = quote ? source.lineAt(quote.syntax.to).number : source.lines;
    const breaks: Array<{ from: number; to: number }> = [];
    let blankFrom: number | null = null;
    let blanks = 0;
    for (let number = from; number <= to; number += 1) {
      const line = source.line(number);
      const origin = containers.listOrigin(fact.node, line);
      if (
        source.sliceString(origin, line.to) === "" &&
        !externalOwnsLine(opaqueIndex, line) &&
        // An enclosing quote stays editable; other quote blocks own their lines.
        !externalRangesAt(quoteIndex, line).some(
          (quote) =>
            !(quote.from <= fact.node.from && quote.to >= fact.node.to),
        )
      ) {
        blankFrom ??= line.from;
        blanks += 1;
      } else {
        if (blanks >= 2) breaks.push({ from: blankFrom!, to: line.from });
        blankFrom = null;
        blanks = 0;
      }
    }
    if (blanks >= 2) breaks.push({ from: blankFrom!, to: source.line(to).to });
    breaksByPath.set(key, breaks);
    return breaks;
  };

  const items: ListItem[] = [];
  const groups: Array<Omit<ListGroup, "items"> & { items: number[] }> = [];
  const rows: ListBodyRow[] = [];
  const opaque: ListOpaqueLeaf[] = [];
  const segments: number[] = [];
  const previousSiblings = new Map<string, number>();
  facts.forEach((fact, index) => {
    const line = source.line(fact.lineNumber);
    const breaks = breaksFor(index);
    let segment = 0;
    let end = breaks.length;
    while (segment < end) {
      const middle = (segment + end) >>> 1;
      if (breaks[middle].to <= line.from) segment = middle + 1;
      else end = middle;
    }
    segments.push(segment);
    const boundary = breaks[segment];
    const owned = {
      from: fact.prefix.full.from,
      to: Math.min(fact.node.to, boundary ? boundary.from - 1 : source.length),
    };
    const parent =
      fact.parent !== null &&
      items[fact.parent].owned.to >= fact.prefix.full.from &&
      !paths[index]
        .slice(paths[fact.parent].length + 1)
        .some((part) => part.kind === "quote")
        ? fact.parent
        : null;
    const family = fact.prefix.orderedValue === null ? "bullet" : "ordered";
    const quoteBoundary = paths[index].findLastIndex(
      (part) => part.kind === "quote",
    );
    const siblingKey =
      paths[index]
        .slice(0, quoteBoundary + 1)
        .map((part) => part.kind + ":" + part.syntax.from)
        .join("/") +
      "|" +
      parent;
    const previous = previousSiblings.get(siblingKey);
    const whitespaceGap = (start: number, end: number): boolean => {
      const firstLine = source.lineAt(start).number;
      const lastLine = source.lineAt(end).number;
      for (let number = firstLine; number <= lastLine; number += 1) {
        const physical = source.line(number);
        const from = Math.max(
          start,
          containers.listOrigin(fact.node, physical),
        );
        if (
          !/^[ \t]*$/.test(source.sliceString(from, Math.min(end, physical.to)))
        )
          return false;
      }
      return true;
    };
    const adjacent =
      previous !== undefined &&
      items[previous].owned.to <= fact.prefix.full.from &&
      segments[previous] === segment &&
      groups[items[previous].group].family === family &&
      whitespaceGap(items[previous].owned.to, fact.prefix.full.from);
    const group = adjacent ? items[previous].group : groups.length;
    if (group === groups.length)
      groups.push({
        owned,
        parent,
        family,
        orderedStart: fact.prefix.orderedValue,
        items: [],
      });
    else
      groups[group] = {
        ...groups[group],
        owned: {
          from: groups[group].owned.from,
          to: Math.max(groups[group].owned.to, owned.to),
        },
      };
    const renderedValue =
      family === "ordered"
        ? groups[group].orderedStart! + groups[group].items.length
        : null;
    groups[group].items.push(index);
    previousSiblings.set(siblingKey, index);
    items.push({
      containerPath: paths[index],
      syntax: { from: fact.node.from, to: fact.node.to },
      owned,
      syntaxParent: fact.parent,
      parent,
      group,
      depth: parent === null ? 0 : items[parent].depth + 1,
      lineNumber: fact.lineNumber,
      prefix: fact.prefix,
      syntaxIndentColumns: fact.syntaxIndentColumns,
      renderedValue,
    });

    const addOpaque = (kind: string, syntax: SourceRange): void => {
      const from = source.lineAt(syntax.from).from;
      const to = source.lineAt(syntax.to).to;
      if (from <= owned.to)
        opaque.push({
          item: index,
          kind,
          syntax: { from: syntax.from, to: syntax.to },
          owned: {
            from: Math.max(from, owned.from),
            to: Math.min(to, owned.to),
          },
        });
    };
    const externalLeaves = new Set<SourceRange>();
    const addExternalForLine = (physical: SourceRange): void => {
      for (const range of externalRangesAt(external, physical)) {
        if (!externalLeaves.has(range)) {
          externalLeaves.add(range);
          addOpaque("external", range);
        }
      }
    };
    let markerBody = true;
    let markerAdded = false;
    for (let child = fact.node.firstChild; child; child = child.nextSibling) {
      if (child.name === "ListMark" || child.name === "QuoteMark") continue;
      if (isEmptyMarkerCodeLeaf(source, fact, child)) continue;
      if (isListNode(child)) {
        if (source.lineAt(child.from).number === line.number)
          markerBody = false;
        for (
          let nested = child.firstChild;
          nested;
          nested = nested.nextSibling
        ) {
          if (
            nested.name === "ListItem" &&
            externalOwnsMarker(external, nested.getChild("ListMark")!)
          )
            addExternalForLine(source.lineAt(nested.from));
        }
        continue;
      }
      if (child.from > owned.to) continue;
      if (child.name !== "Paragraph" && child.name !== "Task") {
        addOpaque(child.name, child);
        if (source.lineAt(child.from).number === line.number)
          markerBody = false;
        continue;
      }
      const initial = source.lineAt(child.from).number === line.number;
      const last = source.lineAt(Math.min(child.to, owned.to)).number;
      for (
        let number = source.lineAt(child.from).number;
        number <= last;
        number += 1
      ) {
        const physical = source.line(number);
        if (externalOwnsLine(external, physical)) {
          addExternalForLine(physical);
          if (number === line.number) markerBody = false;
          continue;
        }
        const marker = number === line.number;
        const origin = marker
          ? fact.prefix.full.to
          : containers.listOrigin(fact.node, physical);
        let bodyFrom = marker
          ? origin
          : origin +
            structuralIndentLength(
              source.sliceString(origin, physical.to),
              fact.syntaxIndentColumns,
              markdownColumns(source.sliceString(physical.from, origin)),
            );
        if (!marker && source.sliceString(bodyFrom, bodyFrom + 1) === "\u200b")
          bodyFrom += 1;
        rows.push({
          item: index,
          lineNumber: number,
          line: { from: physical.from, to: physical.to },
          body: { from: bodyFrom, to: physical.to },
          syntax: { from: child.from, to: child.to },
          kind: marker ? "marker" : initial ? "continuation" : "additional",
        });
        if (marker) markerAdded = true;
      }
    }
    if (markerBody && !markerAdded) {
      rows.push({
        item: index,
        lineNumber: line.number,
        line: { from: line.from, to: line.to },
        body: { from: fact.prefix.full.to, to: line.to },
        syntax: { from: fact.node.from, to: fact.node.to },
        kind: "marker",
      });
    }
  });
  rows.sort((left, right) => left.lineNumber - right.lineNumber);
  const foldableItems = new Set<number>();
  for (const item of items) {
    if (item.parent !== null) foldableItems.add(item.parent);
  }
  for (const child of opaque) {
    if (child.owned.to > source.line(items[child.item].lineNumber).to)
      foldableItems.add(child.item);
  }
  for (const row of rows) {
    if (row.kind === "additional" && row.body.from < row.body.to)
      foldableItems.add(row.item);
  }
  const containerLine = containerReader(source, tree, items, facts);
  return { source, items, groups, rows, opaque, foldableItems, containerLine };
}

export function shiftListRow(row: ListBodyRow, delta: number): ListBodyRow {
  return {
    ...row,
    line: shifted(row.line, delta),
    body: shifted(row.body, delta),
    syntax: shifted(row.syntax, delta),
  };
}

function shifted(range: SourceRange, delta: number): SourceRange {
  return { from: range.from + delta, to: range.to + delta };
}

/** An edit inside a separate top-level paragraph cannot split a list group. */
export function rebaseListModel(
  model: ListModel,
  source: Text,
  tree: MarkdownTree,
  from: number,
  delta: number,
): ListModel {
  if (!delta || (model.items.at(-1)?.syntax.from ?? -1) < from)
    return {
      ...model,
      source,
      containerLine: containerReader(source, tree, model.items),
    };
  const items = model.items.map((item: ListItem) => {
    if (item.syntax.from < from) return item;
    const prefix = item.prefix;
    return {
      ...item,
      syntax: shifted(item.syntax, delta),
      owned: shifted(item.owned, delta),
      containerPath: item.containerPath.map((part: ListItem["containerPath"][number]) => ({
        ...part,
        syntax: shifted(part.syntax, delta),
      })),
      prefix: {
        ...prefix,
        full: shifted(prefix.full, delta),
        outerMarker: shifted(prefix.outerMarker, delta),
        taskToken: prefix.taskToken && shifted(prefix.taskToken, delta),
        delimiter: prefix.delimiter && shifted(prefix.delimiter, delta),
      },
    };
  });
  return {
    ...model,
    source,
    items,
    groups: model.groups.map((group: ListGroup) =>
      group.owned.from < from
        ? group
        : { ...group, owned: shifted(group.owned, delta) },
    ),
    rows: model.rows.map((row) =>
      row.line.from < from ? row : shiftListRow(row, delta),
    ),
    opaque: model.opaque.map((leaf: ListOpaqueLeaf) =>
      leaf.owned.from < from
        ? leaf
        : {
            ...leaf,
            syntax: shifted(leaf.syntax, delta),
            owned: shifted(leaf.owned, delta),
          },
    ),
    containerLine: containerReader(source, tree, items),
  };
}

/** Rows are sorted by physical line. Multiple items can share one line. */
export function rowIndexAtOrAfter(
  rows: readonly { readonly line: SourceRange }[],
  position: number,
): number {
  let low = 0;
  let high = rows.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (rows[middle].line.to < position) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function listBodyAt(
  model: ListModel,
  position: number,
): ListBodyRow | null {
  const { rows } = model;
  for (let i = rowIndexAtOrAfter(rows, position); i < rows.length; i++) {
    const row = rows[i];
    if (row.line.from > position) break;
    if (row.body.from <= position && position <= row.body.to) return row;
  }
  return null;
}

export function listBodyDelimiter(
  model: ListModel,
  row: ListBodyRow,
): SourceRange | null {
  if (row.kind === "marker") return model.items[row.item].prefix.delimiter;
  return model.source.sliceString(row.body.from - 1, row.body.from) === "\u200b"
    ? { from: row.body.from - 1, to: row.body.from }
    : null;
}

export function listLineOrigin(
  model: ListModel,
  item: number,
  lineNumber: number,
): ListContainerLine {
  return model.containerLine(item, lineNumber);
}
