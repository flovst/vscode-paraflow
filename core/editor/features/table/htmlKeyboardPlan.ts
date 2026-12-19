import { htmlTableCellAt, type HtmlTableGrid } from "./htmlGrid";

export type HtmlTableCellMove =
  | { kind: "cell"; row: number; column: number; anchor: number; head: number }
  | { kind: "insert-row"; group: number; index: number }
  | { kind: "exit"; direction: -1 | 1 };
export function planHtmlTableCellMove(
  grid: HtmlTableGrid,
  row: number,
  column: number,
  operation: "next" | "previous" | "enter",
): HtmlTableCellMove {
  const origin = htmlTableCellAt(grid, row, column);
  let next;
  if (operation === "enter") {
    const nextRow = origin.row + origin.cell.rowSpan;
    if (nextRow >= grid.rows) return { kind: "exit", direction: 1 };
    next = htmlTableCellAt(grid, nextRow, origin.column);
  } else {
    const index =
      grid.slots[origin.row][origin.column] + (operation === "next" ? 1 : -1);
    if (index < 0) return { kind: "exit", direction: -1 };
    if (index === grid.anchors.length)
      return {
        kind: "insert-row",
        group: origin.groupIndex,
        index: grid.table.groups[origin.groupIndex].rows.length,
      };
    next = grid.anchors[index];
  }
  return {
    kind: "cell",
    row: next.row,
    column: next.column,
    anchor: 0,
    head: next.cell.body.to - next.cell.body.from,
  };
}
