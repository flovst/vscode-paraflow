import type { Text } from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";
import { calloutCandidate } from "./calloutHeader";
import {
  createContainerSource,
  partialTabExpansion,
} from "../editor/containerSource";

export interface MathRange {
  readonly from: number;
  readonly to: number;
}

export interface MathBodyRow {
  readonly line: MathRange;
  readonly body: MathRange;
  readonly lineNumber: number;
  readonly partialTab: {
    readonly from: number;
    readonly residualColumns: number;
  } | null;
}

export interface MathExpression {
  readonly syntax: MathRange;
  readonly opening: MathRange;
  readonly closing: MathRange;
  readonly display: boolean;
  readonly editable: boolean;
  readonly rows: readonly MathBodyRow[];
}

export interface MathSourceModel {
  readonly source: Text;
  readonly tree: Tree;
  readonly expressions: readonly MathExpression[];
  continuationPrefix(expression: number, lineNumber: number): string;
}

// Queries arrive in source order. An enclosing range can cover many formulas.
function rangeCursor(ranges: readonly MathRange[]) {
  const ordered = [...ranges].sort((a, b) => a.from - b.from);
  let i = 0;
  return (position: number) => {
    while (i < ordered.length && ordered[i].to <= position) i++;
    return i < ordered.length && ordered[i].from <= position;
  };
}

export function buildMathSourceModel(
  source: Text,
  tree: Tree,
  literalRanges: readonly MathRange[],
  readOnlyRanges: readonly MathRange[] = [],
): MathSourceModel {
  const containers = createContainerSource(source, tree);
  const expressions: MathExpression[] = [];
  const readOnly: MathRange[] = [...readOnlyRanges];
  const callouts: MathRange[] = [];
  const candidates: SyntaxNode[] = [];
  const visit = (node: SyntaxNode): void => {
    if (node.name === "MathBlock" || node.name === "MathInline") {
      candidates.push(node);
      return;
    }
    if (node.name === "TableCell" || node.name === "FootnoteDefinition")
      readOnly.push({ from: node.from, to: node.to });
    if (node.name === "Link" || node.name === "Image") {
      const marks = node.getChildren("LinkMark");
      if (marks.length >= 2)
        readOnly.push({ from: node.from, to: marks[1].from });
    }
    if (node.name === "Blockquote") {
      let first = node.firstChild;
      while (first?.name === "QuoteMark") first = first.nextSibling;
      if (
        first?.name === "Paragraph" &&
        calloutCandidate.test(
          source.sliceString(first.from, source.lineAt(first.from).to),
        )
      )
        callouts.push({ from: node.from, to: node.to });
    }
    for (let child = node.firstChild; child; child = child.nextSibling)
      visit(child);
  };
  visit(tree.topNode);
  const literalAt = rangeCursor(literalRanges);
  const readOnlyAt = rangeCursor(readOnly);
  const inCallout = rangeCursor(callouts);
  for (const node of candidates) {
    const marks = node.getChildren("MathMark");
    const opening = { from: marks[0].from, to: marks[0].to };
    const closing = { from: marks[1].from, to: marks[1].to };
    if (literalAt(opening.from)) continue;
    const display = node.name === "MathBlock";
    const editable =
      !readOnlyAt(opening.from) && (display || !inCallout(opening.from));
    const firstLine = source.lineAt(opening.from);
    const lastLine = source.lineAt(closing.from);
    if (!editable && firstLine.number !== lastLine.number) continue;
    const rows: MathBodyRow[] = [];
    for (
      let number = firstLine.number + (display ? 1 : 0);
      number <= lastLine.number - (display ? 1 : 0);
      number++
    ) {
      const line = source.line(number);
      const body = containers.bodyLine(node, number);
      rows.push({
        line: { from: line.from, to: line.to },
        body: {
          from: number === firstLine.number ? opening.to : body.from,
          to: number === lastLine.number ? closing.from : line.to,
        },
        lineNumber: number,
        partialTab: number === firstLine.number ? null : body.partialTab,
      });
    }
    expressions.push({
      syntax: { from: opening.from, to: closing.to },
      opening,
      closing,
      display,
      editable,
      rows,
    });
  }
  return mathModel(source, tree, expressions);
}

function mathModel(source: Text, tree: Tree, expressions: readonly MathExpression[]): MathSourceModel {
  return {
    source,
    tree,
    expressions,
    continuationPrefix(expression, lineNumber) {
      let node = tree.resolveInner(expressions[expression].opening.from, 1);
      while (node.parent && node.name !== "MathInline" && node.name !== "MathBlock")
        node = node.parent;
      return createContainerSource(source, tree).continuationPrefix(node, lineNumber);
    },
  };
}

// The changed word is outside every expression. A formula on the same
// line still needs the new line end, even if its own offsets don't move.
export function rebaseMathSource(
  previous: MathSourceModel,
  source: Text,
  tree: Tree,
  { from, delta }: { from: number; delta: number },
): MathSourceModel {
  const expressions = previous.expressions;
  const lineFrom = source.lineAt(from).from;
  if (!delta || !expressions.length || expressions.at(-1)!.syntax.to < lineFrom)
    return mathModel(source, tree, expressions);
  const move = (at: number) => at < from ? at : at + delta;
  const span = (range: MathRange) => ({ from: move(range.from), to: move(range.to) });
  return mathModel(source, tree, expressions.map(expr => expr.syntax.to < lineFrom ? expr : {
    ...expr,
    syntax: span(expr.syntax),
    opening: span(expr.opening),
    closing: span(expr.closing),
    rows: expr.rows.map(row => ({
      lineNumber: row.lineNumber,
      line: span(row.line),
      body: span(row.body),
      partialTab: row.partialTab && { ...row.partialTab, from: move(row.partialTab.from) },
    })),
  }));
}

export function mathBodyLineText(
  model: MathSourceModel,
  expression: number,
  row: number,
): string {
  const value = model.expressions[expression].rows[row];
  return (
    " ".repeat(value.partialTab?.residualColumns ?? 0) +
    model.source.sliceString(value.body.from, value.body.to)
  );
}

export function mathBodyText(
  model: MathSourceModel,
  expression: number,
): string {
  return model.expressions[expression].rows
    .map((_, row) => mathBodyLineText(model, expression, row))
    .join("\n");
}

/** Expressions are disjoint and ordered, with both syntax edges selectable. */
export function firstMathEndingAtOrAfter(
  model: MathSourceModel,
  position: number,
): number {
  let low = 0, high = model.expressions.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (model.expressions[mid].syntax.to < position) low = mid + 1;
    else high = mid;
  }
  return low;
}

export function mathBodyAt(
  model: MathSourceModel,
  position: number,
): { expression: number; row: number } | null {
  const expression = firstMathEndingAtOrAfter(model, position);
  const value = model.expressions[expression];
  if (!value || value.syntax.from > position) return null;
  const rows = value.rows;
  let row = 0, high = rows.length;
  while (row < high) {
    const mid = (row + high) >>> 1;
    if (rows[mid].body.to < position) row = mid + 1;
    else high = mid;
  }
  const line = rows[row];
  return line && (line.body.from <= position || line.partialTab?.from === position)
    ? { expression, row }
    : null;
}

export function mathPartialTabExpansion(
  model: MathSourceModel,
  expression: number,
  row: number,
): { from: number; to: number; insert: string; bodyOffset: number } | null {
  const value = model.expressions[expression].rows[row];
  return partialTabExpansion(model.source, value.line.from, value.partialTab);
}
