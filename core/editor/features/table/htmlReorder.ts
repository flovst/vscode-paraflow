import type { HtmlTableContent } from "./htmlContent";
import {
  closeHtmlTableSelection,
  type HtmlTableGrid,
  type HtmlTableRectangle,
} from "./htmlGrid";
import type { HtmlTableSource, HtmlTableRejection } from "./htmlSource";
import {
  createHtmlTableEditModel,
  serializeHtmlTableEdit,
  type HtmlTableEditCell,
} from "./htmlSerialization";

export interface HtmlTableReorderAction {
  readonly axis: "row" | "column";
  readonly first: number;
  readonly last: number;
  readonly destination: number;
}
export type HtmlTableReorderPlan =
  | { readonly kind: "noop" }
  | {
      readonly kind: "rejected";
      readonly reason:
        | HtmlTableRejection
        | "grid"
        | "group"
        | "role"
        | "attribute";
    }
  | {
      readonly kind: "change";
      readonly source: string;
      readonly table: HtmlTableSource;
      readonly grid: HtmlTableGrid;
      readonly selection: HtmlTableRectangle;
    };

export function planHtmlTableReorder(
  content: HtmlTableContent,
  action: HtmlTableReorderAction,
): HtmlTableReorderPlan {
  const { grid } = content;
  const { axis, first, last, destination } = action;
  const count = axis === "row" ? grid.rows : grid.columns;
  const size = last - first + 1;
  if (
    !Number.isInteger(first) ||
    !Number.isInteger(last) ||
    !Number.isInteger(destination) ||
    first < 0 ||
    last < first ||
    last >= count ||
    destination < 0 ||
    destination > count - size
  )
    throw new RangeError("Invalid HTML table reorder tracks");
  if (destination === first) return { kind: "noop" };

  const order = Array.from({ length: count }, (_, i) => i);
  const moved = order.splice(first, size);
  order.splice(destination, 0, ...moved);
  const positions: number[] = [];
  order.forEach((old, index) => (positions[old] = index));
  const model = createHtmlTableEditModel(grid.table);
  const originalCells = model.groups.flatMap((g) =>
    g.rows.flatMap((r) => r.cells),
  );
  const rowGroups = model.groups.flatMap((g, index) => g.rows.map(() => index));
  const rows: { column: number; cell: HtmlTableEditCell }[][] = Array.from(
    { length: grid.rows },
    () => [],
  );
  let changed = false;
  for (const [index, anchor] of grid.anchors.entries()) {
    const { cell } = anchor;
    const start = anchor[axis];
    const span = axis === "row" ? cell.rowSpan : cell.columnSpan;
    let min = count,
      max = -1;
    for (let offset = 0; offset < span; offset++) {
      const next = positions[start + offset];
      min = Math.min(min, next);
      max = Math.max(max, next);
    }
    if (max - min + 1 !== span) return { kind: "rejected", reason: "span" };
    const row = axis === "row" ? min : anchor.row;
    const column = axis === "column" ? min : anchor.column;
    const group = rowGroups[row];
    let role = cell.role;
    if (axis === "row") role = grid.anchors[grid.slots[row][column]].cell.role;
    for (let r = row; r < row + cell.rowSpan; r++) {
      if (rowGroups[r] !== group) return { kind: "rejected", reason: "group" };
      if (axis === "row")
        for (let c = column; c < column + cell.columnSpan; c++)
          if (grid.anchors[grid.slots[r][c]].cell.role !== role)
            return { kind: "rejected", reason: "role" };
    }
    if (
      role === "td" &&
      cell.attributes.some(({ name }) => name === "scope" || name === "abbr")
    )
      return { kind: "rejected", reason: "attribute" };
    changed ||=
      row !== anchor.row || column !== anchor.column || role !== cell.role;
    rows[row].push({ column, cell: { ...originalCells[index], role } });
  }
  if (!changed) return { kind: "noop" };
  let rowIndex = 0;
  const groups = model.groups.map((group) => ({
    ...group,
    rows: group.rows.map((row) => ({
      ...row,
      cells: rows[rowIndex++]
        .sort((a, b) => a.column - b.column)
        .map(({ cell }) => cell),
    })),
  }));
  const result = serializeHtmlTableEdit({ ...model, groups });
  if (result.kind === "opaque")
    return { kind: "rejected", reason: result.reason };
  const rectangle =
    axis === "row"
      ? {
          top: destination,
          left: 0,
          bottom: destination + size - 1,
          right: grid.columns - 1,
        }
      : {
          top: 0,
          left: destination,
          bottom: grid.rows - 1,
          right: destination + size - 1,
        };
  return {
    ...result,
    kind: "change",
    selection: closeHtmlTableSelection(result.grid, rectangle),
  };
}
