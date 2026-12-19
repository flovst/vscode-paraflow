import type { EditorView } from "@codemirror/view";
import type { HtmlTableView } from "./htmlTableView";
import { runHtmlTableAction, type HtmlTableTarget } from "./htmlTransaction";
import type { HtmlTableTrackAction } from "./htmlTracks";
import { htmlTableContext } from "./htmlContext";
import { htmlTableFocus } from "./htmlState";
import { htmlTableCellAt } from "./htmlGrid";
import { planHtmlTableCellMove } from "./htmlKeyboardPlan";

export function createHtmlTableNavigation(
  view: EditorView,
  grid: HtmlTableView,
  getTarget: () => HtmlTableTarget,
  onExit: (target: HtmlTableTarget, direction: -1 | 1) => void,
): { destroy(): void } {
  const document = grid.dom.ownerDocument!;
  function current(event: KeyboardEvent | InputEvent) {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      view.composing ||
      !grid.dom.isConnected
    )
      return null;
    const target = getTarget();
    if (
      target.context !== htmlTableContext(view.state) ||
      target.context.source !== view.state.doc
    )
      return null;
    const entry = target.context.tables[target.table],
      focus = htmlTableFocus(view.state);
    if (
      entry?.kind !== "table" ||
      !focus ||
      focus.tableFrom !== entry.table.syntax.from
    )
      return null;
    const origin = htmlTableCellAt(entry.content.grid, focus.row, focus.column);
    const input = grid.cell(origin.row, origin.column),
      projection = input.dom.firstElementChild;
    const selection = document.getSelection();
    if (
      input.composing ||
      !projection?.isConnected ||
      document.activeElement !== projection ||
      !event.target ||
      !projection.contains(event.target as Node) ||
      !selection?.anchorNode ||
      !selection.focusNode ||
      !projection.contains(selection.anchorNode) ||
      !projection.contains(selection.focusNode)
    )
      return null;
    return { target, table: entry.content.grid, origin };
  }
  function applyStructure(
    target: HtmlTableTarget,
    action: HtmlTableTrackAction,
  ) {
    if (view.state.readOnly) return;
    const result = runHtmlTableAction(view, target, action);
    if (result.kind === "applied") {
      const focus = htmlTableFocus(view.state)!;
      grid.focus(focus.row, focus.column, focus.anchor, focus.head);
    }
  }
  function keydown(raw: Event) {
    const event = raw as KeyboardEvent;
    const mod = event.ctrlKey || event.metaKey;
    const structure =
      !event.altKey &&
      mod &&
      ((!event.shiftKey && event.key === "Enter") ||
        (event.shiftKey && event.key === "Backspace"));
    if (
      !structure &&
      (mod ||
        event.altKey ||
        (event.key !== "Tab" && (event.key !== "Enter" || event.shiftKey)))
    )
      return;
    const owner = current(event);
    if (!owner) return;
    event.preventDefault();
    event.stopPropagation();
    if (structure) {
      const row = owner.origin.row;
      if (event.key === "Backspace") {
        applyStructure(owner.target, {
          kind: "delete-rows",
          first: row,
          last: row,
        });
        return;
      }
      const group = owner.origin.groupIndex;
      const index =
        row -
        owner.table.table.groups
          .slice(0, group)
          .reduce((total, group) => total + group.rows.length, 0) +
        1;
      applyStructure(owner.target, { kind: "insert-row", group, index });
      return;
    }
    const move = planHtmlTableCellMove(
      owner.table,
      owner.origin.row,
      owner.origin.column,
      event.key === "Enter" ? "enter" : event.shiftKey ? "previous" : "next",
    );
    switch (move.kind) {
      case "cell":
        grid.focus(move.row, move.column, move.anchor, move.head);
        break;
      case "exit":
        onExit(owner.target, move.direction);
        break;
      case "insert-row":
        if (view.state.readOnly) onExit(owner.target, 1);
        else applyStructure(owner.target, move);
        break;
    }
  }
  function beforeinput(raw: Event) {
    const event = raw as InputEvent;
    if (event.inputType !== "insertParagraph" || !current(event)) return;
    event.preventDefault();
    event.stopPropagation();
  }
  grid.dom.addEventListener("keydown", keydown);
  grid.dom.addEventListener("beforeinput", beforeinput, true);
  return {
    destroy() {
      grid.dom.removeEventListener("keydown", keydown);
      grid.dom.removeEventListener("beforeinput", beforeinput, true);
    },
  };
}
