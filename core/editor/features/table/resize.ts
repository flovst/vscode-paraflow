import type { Tree } from "@lezer/common";
import { createContainerSource } from "../../containerSource";
import { tableCellSource, type MarkdownTableModel } from "./sourceModel";
import { markdownTableRowSource, tableSeparatorTokens } from "./serialization";
import type { TableSourceChange } from "./operations";

export function requireTableSize(columns: number, bodyRows: number): void {
  if (
    !Number.isInteger(columns) ||
    columns < 1 ||
    columns > 100 ||
    !Number.isInteger(bodyRows) ||
    bodyRows < 0 ||
    bodyRows > 1000
  )
    throw new RangeError(
      "Table size must be 1–100 columns and 0–1,000 body rows.",
    );
}

export function planTableResize(
  model: MarkdownTableModel,
  tree: Tree,
  table: number,
  columns: number,
  bodyRows: number,
): readonly TableSourceChange[] | null {
  requireTableSize(columns, bodyRows);
  const owner = model.tables[table];
  if (!owner.editable) return null;
  if (columns === owner.alignments.length && bodyRows === owner.rows.length - 1)
    return [];
  for (let row = 0; row < owner.rows.length; row++)
    for (let column = 0; column < owner.alignments.length; column++)
      if (
        (row > bodyRows || column >= columns) &&
        tableCellSource(model, table, row, column) !== ""
      )
        throw new RangeError(
          "Resize not applied: remove non-empty cells with the row or column actions first.",
        );
  const rows = Array.from({ length: bodyRows + 1 }, (_, row) =>
    markdownTableRowSource(
      Array.from({ length: columns }, (_, column) =>
        row < owner.rows.length && column < owner.alignments.length
          ? tableCellSource(model, table, row, column)
          : "",
      ),
    ),
  );
  const tokens = tableSeparatorTokens(model, table);
  rows.splice(
    1,
    0,
    markdownTableRowSource(
      Array.from({ length: columns }, (_, column) => tokens[column] ?? "---"),
    ),
  );
  const node = tree.resolveInner(owner.syntax.from, 1);
  const prefix = createContainerSource(model.source, tree).continuationPrefix(
    node,
    owner.rows[0].lineNumber,
  );
  return [{ ...owner.syntax, insert: rows.join(`\n${prefix}`) }];
}
