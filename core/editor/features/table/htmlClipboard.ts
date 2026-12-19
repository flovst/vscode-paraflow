import type { ResourceContext } from "../../../preview/resourceResolver";
import { admitHtmlTableContent, type HtmlTableContent } from "./htmlContent";
import { buildHtmlCellEditingModel } from "./htmlCellEditing";
import {
  closeHtmlTableSelection,
  htmlTableCellAt,
  type HtmlTableRectangle,
} from "./htmlGrid";
import {
  createHtmlTableEditModel,
  serializeHtmlTableEdit,
} from "./htmlSerialization";

export type HtmlTableRangeClipboardResult =
  | {
      readonly kind: "clipboard";
      readonly html: string;
      readonly plain: string;
    }
  | { readonly kind: "rejected"; readonly reason: string };

export function htmlTableRangeClipboard(
  content: HtmlTableContent,
  rectangle: HtmlTableRectangle,
  resources: ResourceContext,
): HtmlTableRangeClipboardResult {
  const { grid } = content;
  const bounds = closeHtmlTableSelection(grid, rectangle);
  const origins = new Set(
    grid.anchors
      .filter(
        ({ row, column }) =>
          row >= bounds.top &&
          row <= bounds.bottom &&
          column >= bounds.left &&
          column <= bounds.right,
      )
      .map(({ cell }) => cell),
  );
  const model = createHtmlTableEditModel(grid.table);
  let rowIndex = 0;
  const groups = model.groups
    .map((group) => ({
      ...group,
      rows: group.rows.flatMap((row) => {
        const sourceRow = grid.table.rows[rowIndex];
        const retained = rowIndex >= bounds.top && rowIndex <= bounds.bottom;
        rowIndex++;
        return retained
          ? [
              {
                ...row,
                cells: row.cells.filter((_, index) =>
                  origins.has(sourceRow.cells[index]),
                ),
              },
            ]
          : [];
      }),
    }))
    .filter((group) => group.rows.length > 0);
  const serialized = serializeHtmlTableEdit({ ...model, groups });
  if (serialized.kind === "opaque")
    return { kind: "rejected", reason: serialized.reason };
  const admitted = admitHtmlTableContent(serialized.grid, resources);
  if (admitted.kind === "opaque")
    return { kind: "rejected", reason: admitted.reason };

  const field = (text: string) =>
    /[\t\r\n"]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  const plain: string[][] = [];
  for (let row = bounds.top; row <= bounds.bottom; row++) {
    const cells: string[] = [];
    for (let column = bounds.left; column <= bounds.right; column++) {
      const anchor = htmlTableCellAt(grid, row, column);
      cells.push(
        anchor.row === row && anchor.column === column
          ? buildHtmlCellEditingModel(content, row, column).text
          : "",
      );
    }
    plain.push(cells);
  }
  return {
    kind: "clipboard",
    html: serialized.source,
    plain:
      plain.length === 1 && plain[0].length === 1
        ? plain[0][0]
        : plain.map((row) => row.map(field).join("\t")).join("\n"),
  };
}
