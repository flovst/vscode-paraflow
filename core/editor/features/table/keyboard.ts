import { type Extension } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import {
  createTablePresentationExtension,
  focusMarkdownTable,
  type TablePresentationOptions,
} from "./presentation";
import {
  createTableHistoryExtension,
  dispatchTableChanges,
  runTableAction,
  type TableTarget,
} from "./transaction";
import { planTableCellMove, planTableEmptyBackspace } from "./keyboardPlan";
import { planTableInsertRow } from "./rowOperations";
import { tableFocus } from "./state";
import { createTableExitExtension } from "./exitView";
import { exitMarkdownTable } from "./navigation";
import { createTableSpatialNavigation } from "./spatial";
import { tableRootCaret } from "./rootCaret";

function move(
  view: EditorView,
  target: TableTarget,
  row: number,
  column: number,
  operation: "next" | "previous" | "enter",
) {
  const plan = planTableCellMove(
    target.model,
    target.table,
    row,
    column,
    operation,
  );
  if (plan?.kind === "cell")
    focusMarkdownTable(
      view,
      target.table,
      plan.row,
      plan.column,
      plan.anchor,
      plan.head,
    );
  else if (plan?.kind === "exit")
    exitMarkdownTable(view, target, plan.direction);
}
export function createTableKeyboardExtension(
  options: Omit<TablePresentationOptions, "onEnter" | "onKeyDown">,
): Extension {
  const spatial = createTableSpatialNavigation();
  return [
    tableRootCaret,
    spatial.extension,
    createTableExitExtension(options.onError),
    createTableHistoryExtension(),
    createTablePresentationExtension({
      ...options,
      onEnter: (view, target, row, column) =>
        move(view, target, row, column, "enter"),
      onKeyDown(event, view, target, row, column) {
        if (spatial.onKeyDown(event, view, target, row, column)) return;
        if (event.altKey) return;
        const mod = event.ctrlKey || event.metaKey;
        if (
          (!mod && event.key === "Tab") ||
          (!mod && !event.shiftKey && event.key === "Enter")
        ) {
          event.preventDefault();
          event.stopPropagation();
          move(
            view,
            target,
            row,
            column,
            event.key === "Enter"
              ? "enter"
              : event.shiftKey
                ? "previous"
                : "next",
          );
        } else if (mod && !event.shiftKey && event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          const changes = planTableInsertRow(
            target.model,
            syntaxTree(view.state),
            target.table,
            row,
          );
          if (
            changes &&
            dispatchTableChanges(
              view,
              target,
              changes,
              { row: row + 1, column: 0, anchor: 0, head: 0 },
              "input.table.row",
            )
          )
            focusMarkdownTable(view, target.table, row + 1, 0, 0, 0);
        } else if (mod && event.shiftKey && event.key === "Backspace") {
          event.preventDefault();
          event.stopPropagation();
          if (runTableAction(view, target, { kind: "delete-rows" })) {
            const focus = tableFocus(view.state);
            if (focus)
              focusMarkdownTable(
                view,
                target.table,
                focus.row,
                focus.column,
                focus.anchor,
                focus.head,
              );
            else view.focus();
          }
        } else if (!mod && !event.shiftKey && event.key === "Backspace") {
          const focus = tableFocus(view.state)!;
          const changes = planTableEmptyBackspace(
            target.model,
            target.table,
            row,
            column,
            focus.anchor,
            focus.head,
          );
          if (!changes) return;
          event.preventDefault();
          event.stopPropagation();
          if (dispatchTableChanges(view, target, changes, null, "delete.table"))
            view.focus();
        }
      },
    }),
  ];
}
