import type { EditorView } from "@codemirror/view";
import type { TableCellInputView } from "./cellInputView";
import { tableCellSource } from "./sourceModel";
import {
  tableFocus,
  tableGridBounds,
  tableGridSelection,
  type TableCellAddress,
  type TableFocus,
} from "./state";
import { selectTableRange, type TableTarget } from "./transaction";

export function createTableSelectionKeyboard(
  view: EditorView,
  dom: HTMLElement,
  target: () => TableTarget,
  cell: (row: number, column: number) => TableCellInputView,
  onError: (error: unknown) => void,
): { refresh(): void; destroy(): void } {
  const document = dom.ownerDocument!;
  let textAnchor: {
    model: TableTarget["model"];
    table: number;
    address: TableCellAddress;
    head: TableCellAddress;
    offset: number;
    x: number;
  } | null = null;
  let goal: { x: number; focus: TableFocus } | null = null;
  const reset = () => {
    textAnchor = null;
    goal = null;
  };
  const refresh = () => {
    const selection = tableGridSelection(view.state);
    if (
      textAnchor &&
      (textAnchor.model !== target().model ||
        textAnchor.table !== target().table ||
        selection?.kind !== "cells" ||
        selection.anchor !== textAnchor.address ||
        selection.head !== textAnchor.head)
    )
      textAnchor = null;
    if (goal?.focus !== tableFocus(view.state)) goal = null;
  };
  const length = (address: TableCellAddress) =>
    tableCellSource(target().model, target().table, address.row, address.column)
      .length;
  const consume = (event: KeyboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  const keydown = (event: KeyboardEvent) => {
    try {
      if (
        (event.target as Element).closest(
          ".paraflow-table-actions, .paraflow-table-toolbar",
        )
      )
        return;
      refresh();
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") goal = null;
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        !dom.contains(document.activeElement)
      )
        return;
      const vertical = event.key === "ArrowUp" || event.key === "ArrowDown";
      if (!vertical && event.key !== "ArrowLeft" && event.key !== "ArrowRight")
        return;
      const direction =
        event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
      const owner = target(),
        table = owner.model.tables[owner.table],
        selection = tableGridSelection(view.state);
      if (selection && selection.tableFrom !== table.syntax.from) return;
      if (selection && !event.shiftKey) {
        const bounds = tableGridBounds(view.state)!;
        const address = {
          row: direction < 0 ? bounds.top : bounds.bottom,
          column: direction < 0 ? bounds.left : bounds.right,
        };
        const offset = direction < 0 ? 0 : length(address);
        consume(event);
        if (cell(address.row, address.column).focus(offset, offset)) reset();
        return;
      }
      if (!event.shiftKey) return;
      const focus = tableFocus(view.state);
      if (!selection && focus?.tableFrom !== table.syntax.from) return;
      let anchor: TableCellAddress, head: TableCellAddress;
      if (selection) {
        anchor = selection.anchor;
        head = selection.head;
        consume(event);
        if (
          (selection.kind === "rows" && !vertical) ||
          (selection.kind === "columns" && vertical)
        )
          return;
      } else {
        anchor = head = { row: focus!.row, column: focus!.column };
        const input = cell(head.row, head.column);
        if (document.activeElement !== input.dom) return;
        if (vertical) {
          const rect = input.caretRect();
          if (!rect) return;
          const x = goal?.focus === focus ? goal.x : rect.left;
          const moved = input.moveVertically(direction, x, true);
          consume(event);
          if (moved === "rejected") return;
          goal = {
            x,
            focus: tableFocus(view.state)!,
          };
          if (moved === "moved") return;
        } else {
          if (focus!.head !== (direction < 0 ? 0 : length(head))) {
            consume(event);
            input.moveHorizontally(direction, true);
            return;
          }
          consume(event);
        }
      }
      const next = {
        row: head.row + (vertical ? direction : 0),
        column: head.column + (vertical ? 0 : direction),
      };
      if (
        next.row < 0 ||
        next.row >= table.rows.length ||
        next.column < 0 ||
        next.column >= table.alignments.length
      )
        return;
      if (
        textAnchor &&
        next.row === textAnchor.address.row &&
        next.column === textAnchor.address.column
      ) {
        const input = cell(next.row, next.column);
        const x = textAnchor.x;
        const offset = vertical
          ? input.positionAtEdge(x, direction)
          : direction < 0
            ? length(next)
            : 0;
        if (
          offset !== null &&
          input.focus(textAnchor.offset, offset) &&
          vertical
        )
          goal = { x, focus: tableFocus(view.state)! };
        return;
      }
      const previous = textAnchor;
      if (!selection)
        textAnchor = {
          model: owner.model,
          table: owner.table,
          address: anchor,
          head: next,
          offset: focus!.anchor,
          x: goal?.x ?? cell(anchor.row, anchor.column).caretRect()!.left,
        };
      else if (textAnchor) textAnchor = { ...textAnchor, head: next };
      if (
        selectTableRange(view, owner, selection?.kind ?? "cells", anchor, next)
      ) {
        dom.focus({ preventScroll: true });
        document.getSelection()!.removeAllRanges();
      } else textAnchor = previous;
    } catch (error) {
      reset();
      onError(error);
    }
  };
  const focusout = (event: FocusEvent) => {
    if (!dom.contains(event.relatedTarget as Node | null)) reset();
  };
  dom.addEventListener("keydown", keydown);
  dom.addEventListener("pointerdown", reset, true);
  dom.addEventListener("focusout", focusout);
  return {
    refresh,
    destroy() {
      reset();
      dom.removeEventListener("keydown", keydown);
      dom.removeEventListener("pointerdown", reset, true);
      dom.removeEventListener("focusout", focusout);
    },
  };
}
