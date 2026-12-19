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
  readonly expressions: readonly MathExpression[];
  continuationPrefix(expression: number, lineNumber: number): string;
}

export function buildMathSourceModel(
  source: Text,
  tree: Tree,
  literalRanges: readonly MathRange[],
  readOnlyRanges: readonly MathRange[] = [],
): MathSourceModel {
  const containers = createContainerSource(source, tree);
  const expressions: MathExpression[] = [];
  const scopes: SyntaxNode[] = [];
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
  const owns = (range: MathRange, position: number): boolean =>
    range.from <= position && position < range.to;
  for (const node of candidates) {
    const marks = node.getChildren("MathMark");
    const opening = { from: marks[0].from, to: marks[0].to };
    const closing = { from: marks[1].from, to: marks[1].to };
    if (literalRanges.some((range) => owns(range, opening.from))) continue;
    const display = node.name === "MathBlock";
    const editable =
      !readOnly.some((range) => owns(range, opening.from)) &&
      (display || !callouts.some((range) => owns(range, opening.from)));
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
    scopes.push(node);
  }
  return {
    source,
    expressions,
    continuationPrefix: (expression, lineNumber) =>
      containers.continuationPrefix(scopes[expression], lineNumber),
  };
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

export function mathBodyAt(
  model: MathSourceModel,
  position: number,
): { expression: number; row: number } | null {
  for (
    let expression = 0;
    expression < model.expressions.length;
    expression += 1
  ) {
    const rows = model.expressions[expression].rows;
    for (let row = 0; row < rows.length; row += 1)
      if (
        (rows[row].body.from <= position && position <= rows[row].body.to) ||
        rows[row].partialTab?.from === position
      )
        return { expression, row };
  }
  return null;
}

export function mathPartialTabExpansion(
  model: MathSourceModel,
  expression: number,
  row: number,
): { from: number; to: number; insert: string; bodyOffset: number } | null {
  const value = model.expressions[expression].rows[row];
  return partialTabExpansion(model.source, value.line.from, value.partialTab);
}
