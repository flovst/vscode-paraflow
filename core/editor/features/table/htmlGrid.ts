import type { HtmlTableCell, HtmlTableSource } from "./htmlSource";

export interface HtmlTableAnchor {
  readonly cell: HtmlTableCell;
  readonly row: number;
  readonly column: number;
  readonly groupIndex: number;
}
export interface HtmlTableGrid {
  readonly table: HtmlTableSource;
  readonly rows: number;
  readonly columns: number;
  readonly anchors: readonly HtmlTableAnchor[];
  readonly slots: readonly (readonly number[])[];
}
export type HtmlTableGridResult =
  | { readonly kind: "grid"; readonly grid: HtmlTableGrid }
  | { readonly kind: "opaque"; readonly reason: "span" | "capacity" | "grid" };
export interface HtmlTableRectangle {
  readonly top: number;
  readonly left: number;
  readonly bottom: number;
  readonly right: number;
}

export function buildHtmlTableGrid(
  table: HtmlTableSource,
): HtmlTableGridResult {
  const rows = table.rows.length;
  if (rows > 1000) return { kind: "opaque", reason: "capacity" };
  const slots: number[][] = Array.from({ length: rows }, () => []);
  const anchors: HtmlTableAnchor[] = [];
  let columns = 0,
    rowIndex = 0;
  for (let groupIndex = 0; groupIndex < table.groups.length; groupIndex++) {
    const group = table.groups[groupIndex],
      groupEnd = rowIndex + group.rows.length;
    for (const row of group.rows) {
      let column = 0;
      for (const cell of row.cells) {
        while (slots[rowIndex][column] !== undefined) column++;
        const endColumn = column + cell.columnSpan,
          endRow = rowIndex + cell.rowSpan;
        if (
          cell.columnSpan > 1000 ||
          cell.rowSpan > 1000 ||
          endColumn > 1000 ||
          Math.max(columns, endColumn) * rows > 100000
        )
          return { kind: "opaque", reason: "capacity" };
        if (endRow > groupEnd) return { kind: "opaque", reason: "span" };
        for (let r = rowIndex; r < endRow; r++)
          for (let c = column; c < endColumn; c++)
            if (slots[r][c] !== undefined)
              return { kind: "opaque", reason: "grid" };
        const index = anchors.length;
        anchors.push({ cell, row: rowIndex, column, groupIndex });
        for (let r = rowIndex; r < endRow; r++)
          for (let c = column; c < endColumn; c++) slots[r][c] = index;
        columns = Math.max(columns, endColumn);
        column = endColumn;
      }
      rowIndex++;
    }
  }
  for (const row of slots)
    for (let column = 0; column < columns; column++)
      if (row[column] === undefined) return { kind: "opaque", reason: "grid" };
  return { kind: "grid", grid: { table, rows, columns, anchors, slots } };
}

export function htmlTableCellAt(
  grid: HtmlTableGrid,
  row: number,
  column: number,
): HtmlTableAnchor {
  if (
    !Number.isInteger(row) ||
    !Number.isInteger(column) ||
    row < 0 ||
    column < 0 ||
    row >= grid.rows ||
    column >= grid.columns
  )
    throw new RangeError("Invalid HTML table coordinate");
  return grid.anchors[grid.slots[row][column]];
}

export function closeHtmlTableSelection(
  grid: HtmlTableGrid,
  rectangle: HtmlTableRectangle,
): HtmlTableRectangle {
  htmlTableCellAt(grid, rectangle.top, rectangle.left);
  htmlTableCellAt(grid, rectangle.bottom, rectangle.right);
  if (rectangle.top > rectangle.bottom || rectangle.left > rectangle.right)
    throw new RangeError("Reversed HTML table rectangle");
  let { top, left, bottom, right } = rectangle;
  let changed: boolean;
  do {
    changed = false;
    for (let r = top; r <= bottom; r++)
      for (let c = left; c <= right; c++) {
        const anchor = grid.anchors[grid.slots[r][c]];
        const t = Math.min(top, anchor.row),
          l = Math.min(left, anchor.column),
          b = Math.max(bottom, anchor.row + anchor.cell.rowSpan - 1),
          e = Math.max(right, anchor.column + anchor.cell.columnSpan - 1);
        if (t !== top || l !== left || b !== bottom || e !== right)
          changed = true;
        top = t;
        left = l;
        bottom = b;
        right = e;
      }
  } while (changed);
  return { top, left, bottom, right };
}
