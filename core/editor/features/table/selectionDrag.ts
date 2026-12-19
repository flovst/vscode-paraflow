import type { EditorView } from "@codemirror/view";
import type { TableCellInputView } from "./cellInputView";
import {
  setTableGridSelection,
  tableGridSelection,
  type TableCellAddress,
} from "./state";
import { selectTableRange, type TableTarget } from "./transaction";

export function createTableSelectionDrag(
  view: EditorView,
  dom: HTMLElement,
  target: () => TableTarget,
  cell: (row: number, column: number) => TableCellInputView,
  onError: (error: unknown) => void,
): { refresh(): void; destroy(): void } {
  const addresses = new WeakMap<Element, TableCellAddress>();
  [...dom.querySelectorAll("tr")].forEach((row, index) =>
    [...row.children].forEach((slot, column) =>
      addresses.set(slot, { row: index, column }),
    ),
  );
  return bindGridDrag(dom, cell, slot => addresses.get(slot), () => target().model,
    (anchor, head) => {
      const next = target(), range = tableGridSelection(view.state);
      if (range?.kind === "cells" && range.tableFrom === next.model.tables[next.table].syntax.from &&
          range.head.row === head.row && range.head.column === head.column &&
          range.anchor.row === anchor.row && range.anchor.column === anchor.column) return true;
      return selectTableRange(view, next, "cells", anchor, head);
    }, () => {
      const next = target();
      if (tableGridSelection(view.state)?.tableFrom === next.model.tables[next.table].syntax.from)
        view.dispatch({ effects: setTableGridSelection.of(null) });
    }, onError);
}

// Both table projections keep native text selection until the pointer leaves its cell.
export function bindGridDrag(
  dom: HTMLElement,
  cell: (row: number, column: number) => Pick<TableCellInputView, "focus" | "positionAtPoint">,
  address: (slot: HTMLElement) => TableCellAddress | undefined,
  model: () => object,
  select: (anchor: TableCellAddress, head: TableCellAddress) => boolean,
  clear: () => void,
  onError: (error: unknown) => void,
) {
  const document = dom.ownerDocument;
  let gesture: {
    model: object;
    pointer: number;
    anchor: TableCellAddress;
    offset: number;
    managed: boolean;
  } | null = null;
  const addressAt = (element: Element | null) => {
    const slot = element?.closest<HTMLElement>("th,td");
    return slot && address(slot);
  };
  const guard = (action: () => void) => {
    try {
      action();
    } catch (error) {
      gesture = null;
      onError(error);
    }
  };
  const end = () => {
    gesture = null;
  };
  const current = () => {
    if (gesture && gesture.model !== model()) end();
  };
  const down = (event: PointerEvent) =>
    guard(() => {
      end();
      if (
        event.pointerType !== "mouse" ||
        event.button !== 0 ||
        event.isPrimary === false ||
        event.shiftKey ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey
      )
        return;
      const element = event.target as Element;
      if (element.closest("button")) return;
      const anchor = addressAt(element);
      if (!anchor) return;
      const offset = cell(anchor.row, anchor.column).positionAtPoint(
        event.clientX,
        event.clientY,
      );
      if (offset === null) return;
      gesture = {
        model: model(),
        pointer: event.pointerId,
        anchor,
        offset,
        managed: false,
      };
    });
  const move = (event: PointerEvent) =>
    guard(() => {
      current();
      const drag = gesture;
      if (!drag || event.pointerId !== drag.pointer) return;
      if (!(event.buttons & 1)) {
        end();
        return;
      }
      const head = addressAt(
        document.elementFromPoint(event.clientX, event.clientY),
      );
      if (!head) {
        if (drag.managed) {
          event.preventDefault();
          event.stopPropagation();
        }
        return;
      }
      const same =
        head.row === drag.anchor.row && head.column === drag.anchor.column;
      if (!drag.managed && same) return;
      if (same) {
        const input = cell(head.row, head.column);
        const offset = input.positionAtPoint(event.clientX, event.clientY);
        if (offset === null || !input.focus(drag.offset, offset)) return;
      } else {
        if (!select(drag.anchor, head)) return;
        drag.managed = true;
        dom.focus({ preventScroll: true });
        document.getSelection()!.removeAllRanges();
      }
      event.preventDefault();
      event.stopPropagation();
    });
  const mousemove = (event: MouseEvent) => {
    if (!gesture?.managed) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const up = (event: PointerEvent) => {
    if (gesture?.pointer === event.pointerId) end();
  };
  const focusout = (event: FocusEvent) => {
    if (!dom.contains(event.relatedTarget as Node | null)) end();
  };
  const keydown = (event: KeyboardEvent) => {
    if (event.key === "Escape") end();
  };
  const blur = () =>
    guard(() => {
      const active = gesture;
      end();
      if (active?.managed) clear();
    });
  dom.addEventListener("pointerdown", down, true);
  dom.addEventListener("focusout", focusout);
  dom.addEventListener("keydown", keydown, true);
  document.addEventListener("pointermove", move, {
    capture: true,
    passive: false,
  });
  document.addEventListener("mousemove", mousemove, {
    capture: true,
    passive: false,
  });
  document.addEventListener("pointerup", up);
  document.addEventListener("pointercancel", up);
  document.defaultView!.addEventListener("blur", blur);
  return {
    refresh: current,
    destroy() {
      end();
      dom.removeEventListener("pointerdown", down, true);
      dom.removeEventListener("focusout", focusout);
      dom.removeEventListener("keydown", keydown, true);
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("mousemove", mousemove, true);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", up);
      document.defaultView!.removeEventListener("blur", blur);
    },
  };
}
