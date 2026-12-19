import type { EditorState } from "@codemirror/state";
import { tableContext } from "./context";
import { htmlTableContext } from "./htmlContext";
import type { HtmlTableTarget } from "./htmlTransaction";
import type { TableRange } from "./sourceModel";
import type { TableTarget } from "./transaction";

export type TableBlockOwner =
  | {
      readonly kind: "markdown";
      readonly target: TableTarget;
      readonly syntax: TableRange;
    }
  | {
      readonly kind: "html";
      readonly target: HtmlTableTarget;
      readonly syntax: TableRange;
    };

export function resolveTableBlock(
  state: EditorState,
  tableFrom: number,
): TableBlockOwner | null {
  const model = tableContext(state);
  const markdown = model?.tables.findIndex(
    (table) => table.syntax.from === tableFrom && table.editable,
  );
  if (model && markdown !== undefined && markdown >= 0)
    return {
      kind: "markdown",
      target: { model, table: markdown },
      syntax: model.tables[markdown].syntax,
    };
  const context = htmlTableContext(state);
  const html = context?.tables.findIndex(
    (entry) => entry.table.syntax.from === tableFrom && entry.kind === "table",
  );
  return context && html !== undefined && html >= 0
    ? {
        kind: "html",
        target: { context, table: html },
        syntax: context.tables[html].table.syntax,
      }
    : null;
}
