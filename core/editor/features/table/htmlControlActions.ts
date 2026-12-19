import type { HtmlTableContent } from "./htmlContent";
import type { HtmlTableAction } from "./htmlTransaction";

export type HtmlTableControlRequest =
  | { kind: "merge" | "unmerge" }
  | {
      kind: "select-rows" | "select-columns" | "delete-rows" | "delete-columns";
      first: number;
      last: number;
    }
  | { kind: "insert-row"; group: number; position: number }
  | { kind: "insert-column"; position: number }
  | {
      kind: "move-rows" | "move-columns";
      first: number;
      last: number;
      destination: number;
    };

function index(value: number, maximum: number, label: string): number {
  if (!Number.isInteger(value) || value < 1 || value > maximum)
    throw new RangeError(`${label} must be an integer from 1 to ${maximum}`);
  return value - 1;
}

export function resolveHtmlTableControlAction(
  content: HtmlTableContent,
  request: HtmlTableControlRequest,
):
  | HtmlTableAction
  | { kind: "select-rows" | "select-columns"; first: number; last: number } {
  const { grid } = content;
  switch (request.kind) {
    case "merge":
    case "unmerge":
      return request;
    case "insert-row": {
      const group = index(request.group, grid.table.groups.length, "Row group");
      return {
        kind: "insert-row",
        group,
        index: index(
          request.position,
          grid.table.groups[group].rows.length + 1,
          "Row position",
        ),
      };
    }
    case "insert-column":
      return {
        kind: "insert-column",
        index: index(request.position, grid.columns + 1, "Column position"),
      };
    default: {
      const row =
        request.kind === "select-rows" ||
        request.kind === "delete-rows" ||
        request.kind === "move-rows";
      const count = row ? grid.rows : grid.columns;
      const first = index(
        request.first,
        count,
        row ? "First row" : "First column",
      );
      const last = index(request.last, count, row ? "Last row" : "Last column");
      if (first > last)
        throw new RangeError("First track must not exceed last track");
      if (request.kind === "move-rows" || request.kind === "move-columns")
        return {
          kind: "reorder",
          axis: row ? "row" : "column",
          first,
          last,
          destination: index(
            request.destination,
            count - (last - first + 1) + 1,
            row ? "Row destination" : "Column destination",
          ),
        };
      return { kind: request.kind, first, last };
    }
  }
}
