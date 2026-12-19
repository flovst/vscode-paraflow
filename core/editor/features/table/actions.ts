import type { Tree } from "@lezer/common";
import {
  tableCellSource,
  type MarkdownTableModel,
  type TableAlignment,
} from "./sourceModel";
import type { TableFocus, tableGridBounds } from "./state";
import { planTableAlignment, type TableSourceChange } from "./operations";
import { planTableInsertRow } from "./rowOperations";
import {
  planTableDelete,
  planTableDeleteColumns,
  planTableInsertColumn,
} from "./columnOperations";
import { planTableMove } from "./reordering";
import { markdownTableRowSource, planTableFormatSource } from "./serialization";
import { planTableResize } from "./resize";
import { moveTableAddress, type TableTrackMove } from "./trackShortcut";

export type TableAction =
  | { kind: "format-source" }
  | { kind: "resize"; columns: number; bodyRows: number }
  | { kind: "align"; alignment: TableAlignment }
  | { kind: "insert-row" | "insert-column"; side: "before" | "after" }
  | { kind: "delete-rows" | "delete-columns" | "delete-table" }
  | {
      kind: "reorder";
      axis: "row" | "column";
      first: number;
      last: number;
      destination: number;
    }
  | ({ kind: "move"; followSelection?: boolean } & TableTrackMove);

export function planTableAction(
  model: MarkdownTableModel,
  tree: Tree,
  table: number,
  focus: TableFocus,
  bounds: ReturnType<typeof tableGridBounds>,
  action: TableAction,
): {
  changes: readonly TableSourceChange[];
  focus: Omit<TableFocus, "tableFrom"> | null;
} | null {
  const owner = model.tables[table];
  if (!owner.editable || focus.tableFrom !== owner.syntax.from) return null;
  const range = bounds ?? {
    top: focus.row,
    bottom: focus.row,
    left: focus.column,
    right: focus.column,
  };
  const point = { row: range.top, column: range.left, anchor: 0, head: 0 };
  const original = {
    row: focus.row,
    column: focus.column,
    anchor: focus.anchor,
    head: focus.head,
  };
  const current = bounds ? point : original;
  const remove = () => ({
    changes: planTableDelete(model, table)!,
    focus: null,
  });
  switch (action.kind) {
    case "reorder": {
      const count =
        action.axis === "row" ? owner.rows.length : owner.alignments.length;
      const order = Array.from({ length: count }, (_, index) => index);
      const moved = order.splice(action.first, action.last - action.first + 1);
      order.splice(action.destination, 0, ...moved);
      const axis = action.axis === "row" ? "row" : "column";
      return {
        changes: planTableMove(
          model,
          table,
          action.axis,
          action.first,
          action.last,
          action.destination,
        )!,
        focus: { ...original, [axis]: order.indexOf(original[axis]) },
      };
    }
    case "format-source":
      return { changes: planTableFormatSource(model, table)!, focus: original };
    case "resize":
      return {
        changes: planTableResize(
          model,
          tree,
          table,
          action.columns,
          action.bodyRows,
        )!,
        focus: {
          ...original,
          row: Math.min(original.row, action.bodyRows),
          column: Math.min(original.column, action.columns - 1),
        },
      };
    case "align":
      return {
        changes: planTableAlignment(
          model,
          table,
          range.left,
          range.right,
          action.alignment,
        )!,
        focus: current,
      };
    case "insert-row": {
      const row = action.side === "before" ? range.top : range.bottom + 1;
      return {
        changes: planTableInsertRow(model, tree, table, row - 1)!,
        focus: { ...point, row },
      };
    }
    case "insert-column": {
      const column = action.side === "before" ? range.left : range.right + 1;
      return {
        changes: planTableInsertColumn(model, table, column)!,
        focus: { ...point, column },
      };
    }
    case "delete-rows": {
      const count = range.bottom - range.top + 1;
      if (count === owner.rows.length) return remove();
      const last = owner.rows[range.bottom + (range.top === 0 ? 1 : 0)];
      const first = owner.rows[Math.max(1, range.top)];
      const changes: TableSourceChange[] = [];
      if (range.top === 0)
        changes.push({
          ...owner.rows[0].syntax,
          insert: markdownTableRowSource(
            last.cells.map((_, column) =>
              tableCellSource(model, table, range.bottom + 1, column),
            ),
          ),
        });
      changes.push({
        from: model.source.line(first.lineNumber).from - 1,
        to: model.source.line(last.lineNumber).to,
        insert: "",
      });
      return {
        changes,
        focus: {
          ...point,
          row: Math.min(range.top, owner.rows.length - count - 1),
        },
      };
    }
    case "delete-columns": {
      const count = range.right - range.left + 1;
      if (count === owner.alignments.length) return remove();
      return {
        changes: planTableDeleteColumns(model, table, range.left, range.right)!,
        focus: {
          ...point,
          column: Math.min(range.left, owner.alignments.length - count - 1),
        },
      };
    }
    case "move": {
      const first = action.axis === "row" ? range.top : range.left;
      const last = action.axis === "row" ? range.bottom : range.right;
      const size =
        action.axis === "row" ? owner.rows.length : owner.alignments.length;
      const destination = first + action.direction;
      if (destination < 0 || last + action.direction >= size) return null;
      return {
        changes: planTableMove(
          model,
          table,
          action.axis,
          first,
          last,
          destination,
        )!,
        focus: moveTableAddress(
          action.followSelection ? original : current,
          action,
        ),
      };
    }
    case "delete-table":
      return remove();
  }
}
