import { Text } from "@codemirror/state";
import {
  admitHtmlTableContent,
  parseHtmlTableStyles,
  type HtmlTableContent,
  type HtmlTableContentRejection,
} from "./htmlContent";
import { readHtmlTableSource, type HtmlTableRejection } from "./htmlSource";
import { buildHtmlTableGrid } from "./htmlGrid";
import { resolveHtmlCellInputEndpoints } from "./htmlCellInputEndpoints";
import {
  buildHtmlCellEditingModel,
  htmlCellSourcePosition,
  htmlCellTextPosition,
} from "./htmlCellEditing";
import { formatHtmlTextTree } from "./htmlTextFormatTree";
import type { TableSourceChange } from "./operations";
import type { ResourceContext } from "../../../preview/resourceResolver";

export type HtmlTextFormatMark =
  | "bold"
  | "italic"
  | "underline"
  | "strikethrough"
  | "highlight"
  | "code"
  | "subscript"
  | "superscript";
export type HtmlTextFormatProperty =
  | "font-weight"
  | "font-style"
  | "font-size"
  | "color"
  | "background-color";
export type HtmlTextFormatAction =
  | {
      readonly kind: "add-mark" | "remove-mark";
      readonly mark: HtmlTextFormatMark;
    }
  | {
      readonly kind: "set-style";
      readonly property: HtmlTextFormatProperty;
      readonly value: string;
    }
  | {
      readonly kind: "remove-style";
      readonly property: HtmlTextFormatProperty;
    }
  | { readonly kind: "reset-inline" };
export type HtmlTableTextFormatPlan =
  | { readonly kind: "noop" }
  | {
      readonly kind: "rejected";
      readonly reason: HtmlTableRejection | HtmlTableContentRejection | "grid";
    }
  | {
      readonly kind: "change";
      readonly change: TableSourceChange;
      readonly anchor: number;
      readonly head: number;
      readonly content: HtmlTableContent;
    };

export function planHtmlTableTextFormat(
  content: HtmlTableContent,
  resources: ResourceContext,
  row: number,
  column: number,
  anchor: number,
  head: number,
  action: HtmlTextFormatAction,
): HtmlTableTextFormatPlan {
  const model = buildHtmlCellEditingModel(content, row, column);
  const body = model.cell.body;
  const from = body.from + Math.min(anchor, head),
    to = body.from + Math.max(anchor, head);
  const { cell } = resolveHtmlCellInputEndpoints(
    content,
    row,
    column,
    from,
    to,
  );
  const source = content.grid.table.source;
  for (const position of [from, to]) {
    const pair = source.sliceString(position - 1, position + 1);
    if (/^[\uD800-\uDBFF][\uDC00-\uDFFF]$/.test(pair))
      throw new RangeError("HTML format endpoint splits a surrogate pair");
  }
  if (anchor === head) return { kind: "noop" };
  if (action.kind === "set-style") {
    const parsed = parseHtmlTableStyles(`${action.property}: ${action.value}`);
    if (parsed?.length !== 1 || parsed[0].property !== action.property)
      return { kind: "rejected", reason: "style" };
    action = { ...action, value: parsed[0].value };
  }
  const insert = formatHtmlTextTree(source, cell.children, from, to, action);
  if (insert === null) return { kind: "noop" };
  const change = { ...body, insert };
  const next = source.replace(body.from, body.to, Text.of(insert.split("\n")));
  const table = content.grid.table;
  const read = readHtmlTableSource(
    next,
    {
      from: table.syntax.from,
      to: table.syntax.to + insert.length - (body.to - body.from),
    },
    table.continuationPrefix,
  );
  if (read.kind === "opaque") return { kind: "rejected", reason: read.reason };
  const built = buildHtmlTableGrid(read.table);
  if (built.kind === "opaque")
    return { kind: "rejected", reason: built.reason };
  const admitted = admitHtmlTableContent(built.grid, resources);
  if (admitted.kind === "opaque")
    return { kind: "rejected", reason: admitted.reason };
  const after = buildHtmlCellEditingModel(admitted.content, row, column);
  if (
    after.text !== model.text ||
    built.grid.rows !== content.grid.rows ||
    built.grid.columns !== content.grid.columns
  )
    return { kind: "rejected", reason: "content" };
  const start = htmlCellTextPosition(model, from, 1),
    end = htmlCellTextPosition(model, to, -1);
  // Prefer inner text boundaries so the root selection excludes new wrappers.
  const left = htmlCellSourcePosition(after, start, 1) - after.cell.body.from,
    right = htmlCellSourcePosition(after, end, -1) - after.cell.body.from;
  return {
    kind: "change",
    change,
    anchor: anchor < head ? left : right,
    head: anchor < head ? right : left,
    content: admitted.content,
  };
}
