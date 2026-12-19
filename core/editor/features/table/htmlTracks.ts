import type { HtmlTableContent } from "./htmlContent";
import {
  closeHtmlTableSelection,
  htmlTableCellAt,
  type HtmlTableGrid,
  type HtmlTableRectangle,
} from "./htmlGrid";
import type { HtmlTableSource } from "./htmlSource";
import { htmlTableCellSource } from "./htmlSource";
import {
  createHtmlTableEditModel,
  serializeHtmlTableEdit,
  type HtmlTableEditCell,
  type HtmlTableSerializationResult,
} from "./htmlSerialization";

export type HtmlTableTrackAction =
  | {
      readonly kind: "insert-row";
      readonly group: number;
      readonly index: number;
    }
  | { readonly kind: "insert-column"; readonly index: number }
  | {
      readonly kind: "delete-rows" | "delete-columns";
      readonly first: number;
      readonly last: number;
    };

export type HtmlTableTrackResult =
  | {
      readonly kind: "rejected";
      readonly reason:
        | Extract<HtmlTableSerializationResult, { kind: "opaque" }>["reason"]
        | "empty-table"
        | "nonempty-tracks";
    }
  | {
      readonly kind: "change";
      readonly source: string;
      readonly table: HtmlTableSource;
      readonly grid: HtmlTableGrid;
      readonly selection: HtmlTableRectangle;
    };

function indexIn(index: number, last: number): void {
  if (!Number.isInteger(index) || index < 0 || index > last)
    throw new RangeError("Invalid HTML table track index");
}

function insertTrack(
  start: number,
  span: number,
  index: number,
): [number, number] {
  return start >= index
    ? [start + 1, span]
    : [start, span + (index < start + span ? 1 : 0)];
}

function deleteTracks(
  start: number,
  span: number,
  first: number,
  last: number,
): [number, number] {
  const overlap = Math.max(
    0,
    Math.min(start + span, last + 1) - Math.max(start, first),
  );
  return [
    start - Math.max(0, Math.min(start, last + 1) - first),
    span - overlap,
  ];
}

function emptyCell(role: HtmlTableEditCell["role"]): HtmlTableEditCell {
  return { role, rowSpan: 1, columnSpan: 1, attributes: [], body: "" };
}

export function planHtmlTableResize(
  content: HtmlTableContent,
  rows: number,
  columns: number,
): HtmlTableTrackResult | { kind: "noop" } {
  if (
    !Number.isInteger(rows) ||
    !Number.isInteger(columns) ||
    rows < 1 ||
    columns < 1
  )
    throw new RangeError("Enter at least one row and one column.");
  if (rows > 1000 || columns > 1000 || rows * columns > 100000)
    return { kind: "rejected", reason: "capacity" };
  const { grid } = content;
  if (rows === grid.rows && columns === grid.columns) return { kind: "noop" };
  if (
    grid.table.rows.slice(rows).some((row) => row.attributes.length) ||
    grid.anchors.some(
      ({ row, column, cell }) =>
        (row >= rows || column >= columns) &&
        (htmlTableCellSource(grid.table, cell).trim() ||
          cell.attributes.some(
            ({ name }) => name !== "rowspan" && name !== "colspan",
          )),
    )
  )
    return { kind: "rejected", reason: "nonempty-tracks" };

  const model = createHtmlTableEditModel(grid.table);
  let row = 0;
  let index = 0;
  const groups = model.groups.map((group) => ({
    ...group,
    rows: group.rows.flatMap((original) => {
      const current = row++;
      const cells = original.cells.flatMap((cell) => {
        const { column } = grid.anchors[index++];
        return column < columns
          ? [
              {
                ...cell,
                rowSpan: Math.min(cell.rowSpan, rows - current),
                columnSpan: Math.min(cell.columnSpan, columns - column),
              },
            ]
          : [];
      });
      if (current >= rows) return [];
      for (let c = grid.columns; c < columns; c++) {
        const neighbor = grid.columns
          ? htmlTableCellAt(grid, current, grid.columns - 1).cell.role
          : group.kind === "thead"
            ? "th"
            : "td";
        cells.push(emptyCell(neighbor));
      }
      return [{ ...original, cells }];
    }),
  }));
  if (rows > grid.rows) {
    const group = groups.at(-1)!;
    for (let r = grid.rows; r < rows; r++)
      group.rows.push({
        attributes: [],
        cells: Array.from({ length: columns }, () =>
          emptyCell(group.kind === "thead" ? "th" : "td"),
        ),
      });
  }
  const serialized = serializeHtmlTableEdit({ ...model, groups });
  if (serialized.kind === "opaque")
    return { kind: "rejected", reason: serialized.reason };
  const anchor = {
    top: Math.max(0, Math.min(grid.rows, rows) - 1),
    left: Math.max(0, Math.min(grid.columns, columns) - 1),
  };
  return {
    ...serialized,
    kind: "change",
    selection: closeHtmlTableSelection(serialized.grid, {
      ...anchor,
      bottom: anchor.top,
      right: anchor.left,
    }),
  };
}

export function planHtmlTableTrack(
  content: HtmlTableContent,
  action: HtmlTableTrackAction,
): HtmlTableTrackResult {
  const { grid } = content;
  const rowAction =
    action.kind === "insert-row" || action.kind === "delete-rows";
  let rows = grid.rows,
    columns = grid.columns,
    track: number;
  if (action.kind === "insert-row") {
    indexIn(action.group, grid.table.groups.length - 1);
    indexIn(action.index, grid.table.groups[action.group].rows.length);
    track = action.index;
    for (let g = 0; g < action.group; g++)
      track += grid.table.groups[g].rows.length;
    rows++;
  } else if (action.kind === "insert-column") {
    indexIn(action.index, columns);
    track = action.index;
    columns++;
  } else {
    const count = rowAction ? rows : columns;
    indexIn(action.first, count - 1);
    indexIn(action.last, count - 1);
    if (action.first > action.last)
      throw new RangeError("Reversed HTML table track range");
    const removed = action.last - action.first + 1;
    if (removed === count) return { kind: "rejected", reason: "empty-table" };
    if (rowAction) rows -= removed;
    else columns -= removed;
    track = Math.min(action.first, (rowAction ? rows : columns) - 1);
  }
  if (rows > 1000 || columns > 1000 || rows * columns > 100000)
    return { kind: "rejected", reason: "capacity" };

  const model = createHtmlTableEditModel(grid.table);
  const originalCells = model.groups.flatMap((g) =>
    g.rows.flatMap((r) => r.cells),
  );
  let originalRow = 0;
  const groups = model.groups.map((group) => ({
    ...group,
    rows: group.rows
      .filter(() => {
        const r = originalRow++;
        return (
          action.kind !== "delete-rows" || r < action.first || r > action.last
        );
      })
      .map((row) => ({
        attributes: row.attributes,
        cells: [] as { column: number; cell: HtmlTableEditCell }[],
      })),
  }));
  if (action.kind === "insert-row")
    groups[action.group].rows.splice(action.index, 0, {
      attributes: [],
      cells: [],
    });
  const outputRows = groups.flatMap((g) => g.rows);

  grid.anchors.forEach((anchor, index) => {
    let row = anchor.row,
      column = anchor.column,
      rowSpan = anchor.cell.rowSpan,
      columnSpan = anchor.cell.columnSpan;
    switch (action.kind) {
      case "insert-row":
        [row, rowSpan] = insertTrack(row, rowSpan, track);
        break;
      case "insert-column":
        [column, columnSpan] = insertTrack(column, columnSpan, track);
        break;
      case "delete-rows":
        [row, rowSpan] = deleteTracks(row, rowSpan, action.first, action.last);
        break;
      case "delete-columns":
        [column, columnSpan] = deleteTracks(
          column,
          columnSpan,
          action.first,
          action.last,
        );
        break;
    }
    if (rowSpan && columnSpan)
      outputRows[row].cells.push({
        column,
        cell: { ...originalCells[index], rowSpan, columnSpan },
      });
  });

  if (action.kind === "insert-row") {
    const group = grid.table.groups[action.group];
    const neighborRow = action.index > 0 ? track - 1 : track;
    for (let column = 0; column < columns; column++) {
      const neighbor = group.rows.length
        ? htmlTableCellAt(grid, neighborRow, column)
        : null;
      if (
        neighbor &&
        neighbor.row < track &&
        neighbor.row + neighbor.cell.rowSpan > track
      )
        continue;
      outputRows[track].cells.push({
        column,
        cell: emptyCell(
          neighbor ? neighbor.cell.role : group.kind === "thead" ? "th" : "td",
        ),
      });
    }
  } else if (action.kind === "insert-column") {
    for (let row = 0; row < rows; row++) {
      const neighbor = htmlTableCellAt(grid, row, track > 0 ? track - 1 : 0);
      if (
        neighbor.column < track &&
        neighbor.column + neighbor.cell.columnSpan > track
      )
        continue;
      outputRows[row].cells.push({
        column: track,
        cell: emptyCell(neighbor.cell.role),
      });
    }
  }

  const serialized = serializeHtmlTableEdit({
    ...model,
    groups: groups.map((group) => ({
      ...group,
      rows: group.rows.map((row) => ({
        attributes: row.attributes,
        cells: row.cells
          .sort((a, b) => a.column - b.column)
          .map(({ cell }) => cell),
      })),
    })),
  });
  if (serialized.kind === "opaque")
    return { kind: "rejected", reason: serialized.reason };
  const selection = closeHtmlTableSelection(
    serialized.grid,
    rowAction
      ? { top: track, bottom: track, left: 0, right: columns - 1 }
      : { top: 0, bottom: rows - 1, left: track, right: track },
  );
  return { ...serialized, kind: "change", selection };
}
