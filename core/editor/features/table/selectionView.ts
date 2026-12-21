import type { EditorView } from "@codemirror/view";
import {
  setTableGridSelection,
  tableFocus,
  tableGridBounds,
  tableGridSelection,
  type TableCellAddress,
  type TableGridSelection,
} from "./state";
import { selectTableRange, type TableTarget } from "./transaction";
import { presentTableGridCell } from "./gridSelectionPresentation";

export function createTableSelectionView(
  view: EditorView,
  dom: HTMLElement,
  target: () => TableTarget,
  focusCell: (row: number, column: number) => void,
  onError: (error: unknown) => void,
): { refresh(): void; destroy(): void } {
  const document = dom.ownerDocument!;
  const slots = [...dom.querySelectorAll("tr")].map(
    (row) => [...row.children] as HTMLElement[],
  );
  const addresses = new WeakMap<HTMLElement, TableCellAddress>();
  let suppressMouse = false;
  const ownSelection = (): TableGridSelection | null => {
    const selection = tableGridSelection(view.state);
    return selection?.tableFrom ===
      target().model.tables[target().table].syntax.from
      ? selection
      : null;
  };
  const guard = (action: () => void) => {
    try {
      action();
    } catch (error) {
      onError(error);
    }
  };
  const clear = () => {
    if (ownSelection())
      view.dispatch(
        view.state.update({ effects: setTableGridSelection.of(null) }),
      );
  };
  slots.forEach((row, rowIndex) =>
    row.forEach((slot, column) => {
      addresses.set(slot, { row: rowIndex, column });
    }),
  );
  const pointerdown = (event: PointerEvent) =>
    guard(() => {
      if (
        event.button !== 0 ||
        event.isPrimary === false ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      )
        return;
      const slot = (event.target as Element).closest(
        "th,td",
      ) as HTMLElement | null;
      const address = slot && addresses.get(slot);
      if (!address) return;
      const selection = ownSelection();
      const focus = tableFocus(view.state);
      const anchor =
        selection?.anchor ??
        (focus?.tableFrom === target().model.tables[target().table].syntax.from
          ? { row: focus.row, column: focus.column }
          : null);
      if (
        event.shiftKey &&
        anchor &&
        (selection ||
          anchor.row !== address.row ||
          anchor.column !== address.column)
      ) {
        if (!selectTableRange(view, target(), "cells", anchor, address)) return;
        suppressMouse = true;
        event.preventDefault();
        event.stopPropagation();
        dom.focus({ preventScroll: true });
      } else clear();
    });
  const mousedown = (event: MouseEvent) => {
    if (!suppressMouse) return;
    // Privileged Gecko cannot cancel pointerdown; block its mouse default here.
    event.preventDefault();
    event.stopPropagation();
  };
  const pointerup = () => {
    suppressMouse = false;
  };
  const keydown = (event: KeyboardEvent) =>
    guard(() => {
      if (
        (event.target as Element).closest(
          ".paraflow-table-actions, .paraflow-table-toolbar",
        )
      )
        return;
      const selection = ownSelection();
      if (!selection || event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      focusCell(selection.anchor.row, selection.anchor.column);
    });
  const focusout = (event: FocusEvent) =>
    guard(() => {
      if (!dom.contains(event.relatedTarget as Node | null)) clear();
    });
  dom.tabIndex = -1;
  dom.addEventListener("pointerdown", pointerdown, {
    capture: true,
    passive: false,
  });
  dom.addEventListener("mousedown", mousedown, {
    capture: true,
    passive: false,
  });
  dom.addEventListener("keydown", keydown, true);
  dom.addEventListener("focusout", focusout);
  document.addEventListener("pointerup", pointerup);
  document.addEventListener("pointercancel", pointerup);
  let painted: TableGridSelection | null | undefined;
  return {
    refresh() {
      const selection = ownSelection();
      if (selection === painted) return;
      painted = selection;
      const bounds = selection ? tableGridBounds(view.state)! : null;
      dom.toggleAttribute("data-grid-selection", selection !== null);
      slots.forEach((row, rowIndex) =>
        row.forEach((slot, column) =>
          presentTableGridCell(slot, bounds, rowIndex, column),
        ),
      );
    },
    destroy() {
      dom.removeEventListener("pointerdown", pointerdown, true);
      dom.removeEventListener("mousedown", mousedown, true);
      dom.removeEventListener("keydown", keydown, true);
      dom.removeEventListener("focusout", focusout);
      document.removeEventListener("pointerup", pointerup);
      document.removeEventListener("pointercancel", pointerup);
    },
  };
}
