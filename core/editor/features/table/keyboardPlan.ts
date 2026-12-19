import { tableCellSource, type MarkdownTableModel } from "./sourceModel";
import type { TableSourceChange } from "./operations";
import { planTableDelete } from "./columnOperations";

export type TableCellMove =
  | { kind: "cell"; row: number; column: number; anchor: number; head: number }
  | { kind: "exit"; direction: -1 | 1 };
export function planTableCellMove(
  model: MarkdownTableModel,
  table: number,
  row: number,
  column: number,
  operation: "next" | "previous" | "enter",
): TableCellMove | null {
  const owner = model.tables[table];
  if (!owner.editable) return null;
  const width = owner.alignments.length;
  const index =
    row * width +
    column +
    (operation === "enter" ? width : operation === "next" ? 1 : -1);
  if (index < 0 || index >= owner.rows.length * width)
    return { kind: "exit", direction: index < 0 ? -1 : 1 };
  const nextRow = Math.floor(index / width),
    nextColumn = index % width;
  return {
    kind: "cell",
    row: nextRow,
    column: nextColumn,
    anchor: 0,
    head: tableCellSource(model, table, nextRow, nextColumn).length,
  };
}
export function planTableEmptyBackspace(
  model: MarkdownTableModel,
  table: number,
  row: number,
  column: number,
  anchor: number,
  head: number,
): readonly TableSourceChange[] | null {
  if (row !== 0 || column !== 0 || anchor !== 0 || head !== 0) return null;
  if (
    model.tables[table].rows.some((line, r) =>
      line.cells.some((_, c) => tableCellSource(model, table, r, c).length),
    )
  )
    return null;
  return planTableDelete(model, table);
}
