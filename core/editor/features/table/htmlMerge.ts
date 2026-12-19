import type { HtmlTableContent } from "./htmlContent";
import {
  closeHtmlTableSelection,
  type HtmlTableAnchor,
  type HtmlTableGrid,
  type HtmlTableRectangle,
} from "./htmlGrid";
import {
  htmlTableCellSource,
  type HtmlTableCell,
  type HtmlTableSource,
} from "./htmlSource";
import {
  createHtmlTableEditModel,
  serializeHtmlTableEdit,
  type HtmlTableEditCell,
  type HtmlTableEditModel,
  type HtmlTableSerializationResult,
} from "./htmlSerialization";

export type HtmlTableMergePlan =
  | { readonly kind: "noop" }
  | {
      readonly kind: "rejected";
      readonly reason:
        | "group"
        | "role"
        | Extract<HtmlTableSerializationResult, { kind: "opaque" }>["reason"];
    }
  | {
      readonly kind: "change";
      readonly source: string;
      readonly table: HtmlTableSource;
      readonly grid: HtmlTableGrid;
      readonly selection: HtmlTableRectangle;
      readonly discardedCells: readonly HtmlTableCell[];
    };

function selectedAnchors(
  grid: HtmlTableGrid,
  rectangle: HtmlTableRectangle,
): readonly HtmlTableAnchor[] {
  const closed = closeHtmlTableSelection(grid, rectangle);
  if (
    closed.top !== rectangle.top ||
    closed.left !== rectangle.left ||
    closed.bottom !== rectangle.bottom ||
    closed.right !== rectangle.right
  )
    throw new RangeError("HTML table operation requires a closed selection");
  return grid.anchors.filter(
    (anchor) =>
      anchor.row >= rectangle.top &&
      anchor.row <= rectangle.bottom &&
      anchor.column >= rectangle.left &&
      anchor.column <= rectangle.right,
  );
}

interface PositionedCell {
  readonly row: number;
  readonly column: number;
  readonly cell: HtmlTableEditCell;
}

function positionedModel(grid: HtmlTableGrid): {
  model: HtmlTableEditModel;
  cells: PositionedCell[];
} {
  const model = createHtmlTableEditModel(grid.table);
  const editCells = model.groups.flatMap((group) =>
    group.rows.flatMap((row) => row.cells),
  );
  // Both the grid anchors and B's edit cells retain original source order.
  return {
    model,
    cells: grid.anchors.map((anchor, i) => ({
      row: anchor.row,
      column: anchor.column,
      cell: editCells[i],
    })),
  };
}

function finish(
  model: HtmlTableEditModel,
  cells: readonly PositionedCell[],
  rectangle: HtmlTableRectangle,
  discardedCells: readonly HtmlTableCell[],
): HtmlTableMergePlan {
  const rows: PositionedCell[][] = Array.from(
    {
      length: model.groups.reduce(
        (count, group) => count + group.rows.length,
        0,
      ),
    },
    () => [],
  );
  for (const cell of cells) rows[cell.row].push(cell);
  for (const row of rows) row.sort((a, b) => a.column - b.column);
  let rowIndex = 0;
  const edited: HtmlTableEditModel = {
    ...model,
    groups: model.groups.map((group) => ({
      ...group,
      rows: group.rows.map((row) => ({
        ...row,
        cells: rows[rowIndex++].map((positioned) => positioned.cell),
      })),
    })),
  };
  const result = serializeHtmlTableEdit(edited);
  if (result.kind === "opaque")
    return { kind: "rejected", reason: result.reason };
  return {
    kind: "change",
    source: result.source,
    table: result.table,
    grid: result.grid,
    selection: { ...rectangle },
    discardedCells,
  };
}

export function planHtmlTableMerge(
  content: HtmlTableContent,
  rectangle: HtmlTableRectangle,
): HtmlTableMergePlan {
  const { grid } = content;
  const selected = selectedAnchors(grid, rectangle);
  if (selected.length === 1) return { kind: "noop" };
  const first = selected[0];
  if (selected.some((anchor) => anchor.groupIndex !== first.groupIndex))
    return { kind: "rejected", reason: "group" };
  if (selected.some((anchor) => anchor.cell.role !== first.cell.role))
    return { kind: "rejected", reason: "role" };
  const indexes = new Set(
    selected.map((anchor) => grid.slots[anchor.row][anchor.column]),
  );
  const { model, cells } = positionedModel(grid);
  const retained = cells[grid.slots[rectangle.top][rectangle.left]];
  const merged: PositionedCell = {
    ...retained,
    cell: {
      ...retained.cell,
      rowSpan: rectangle.bottom - rectangle.top + 1,
      columnSpan: rectangle.right - rectangle.left + 1,
    },
  };
  const discarded = selected
    .slice(1)
    .filter(
      ({ cell }) =>
        !/^[ \t\r\n\f]*$/.test(htmlTableCellSource(grid.table, cell)) ||
        cell.attributes.some(
          ({ name }) => name !== "rowspan" && name !== "colspan",
        ),
    )
    .map(({ cell }) => cell);
  return finish(
    model,
    [...cells.filter((_, i) => !indexes.has(i)), merged],
    rectangle,
    discarded,
  );
}

export function planHtmlTableUnmerge(
  content: HtmlTableContent,
  rectangle: HtmlTableRectangle,
): HtmlTableMergePlan {
  const { grid } = content;
  const selected = selectedAnchors(grid, rectangle).filter(
    ({ cell }) => cell.rowSpan > 1 || cell.columnSpan > 1,
  );
  if (!selected.length) return { kind: "noop" };
  const indexes = new Set(
    selected.map((anchor) => grid.slots[anchor.row][anchor.column]),
  );
  const { model, cells } = positionedModel(grid);
  const replacement = cells.filter((_, i) => !indexes.has(i));
  for (const anchor of selected) {
    const original = cells[grid.slots[anchor.row][anchor.column]].cell;
    for (let row = anchor.row; row < anchor.row + original.rowSpan; row++) {
      for (
        let column = anchor.column;
        column < anchor.column + original.columnSpan;
        column++
      ) {
        replacement.push({
          row,
          column,
          cell:
            row === anchor.row && column === anchor.column
              ? { ...original, rowSpan: 1, columnSpan: 1 }
              : {
                  role: original.role,
                  rowSpan: 1,
                  columnSpan: 1,
                  attributes: [],
                  body: "",
                },
        });
      }
    }
  }
  return finish(model, replacement, rectangle, []);
}
