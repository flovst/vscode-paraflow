import { bindGridDrag } from "./selectionDrag";
import type { EditorView } from "@codemirror/view";
import type { HtmlTableView } from "./htmlTableView";
import { moveHtmlTableTracks, type HtmlTableTarget } from "./htmlTransaction";
import { htmlTableContext } from "./htmlContext";
import {
  htmlTableFocus,
  htmlTableGridBounds,
  htmlTableGridSelection,
} from "./htmlState";
import type { HtmlTableCellAddress } from "./htmlEffects";
import {
  clearHtmlTableRange,
  selectHtmlTableRange,
} from "./htmlGridSelectionTransaction";
import { runTableHistory } from "./transaction";
import { presentTableGridCell } from "./gridSelectionPresentation";
import { tableTrackShortcut } from "./trackShortcut";

export function createHtmlTableSelectionView(
  view: EditorView,
  grid: HtmlTableView,
  getTarget: () => HtmlTableTarget,
  onError: (error: unknown) => void,
): { refresh(): void; destroy(): void } {
  const dom = grid.dom,
    document = dom.ownerDocument!;
  const addresses = new Map<HTMLElement, HtmlTableCellAddress>();
  let destroyed = false,
    suppressMouse = false;
  let mappedTarget: HtmlTableTarget | null = null;
  let readOnly = view.state.readOnly;
  const previousTabIndex = dom.getAttribute("tabindex");
  dom.tabIndex = -1;

  function current() {
    if (destroyed) return null;
    const target = getTarget();
    if (
      target.context !== htmlTableContext(view.state) ||
      target.context.source !== view.state.doc
    )
      return null;
    const entry = target.context.tables[target.table];
    return entry?.kind === "table"
      ? { target, table: entry.content.grid }
      : null;
  }
  function ownRange(owner: NonNullable<ReturnType<typeof current>>) {
    const range = htmlTableGridSelection(view.state);
    return range?.tableFrom === owner.table.table.syntax.from ? range : null;
  }
  function composing(owner: NonNullable<ReturnType<typeof current>>) {
    return (
      view.composing ||
      owner.table.anchors.some(
        (origin) => grid.cell(origin.row, origin.column).composing,
      )
    );
  }
  function guard(action: () => void) {
    try {
      action();
    } catch (error) {
      onError(error);
    }
  }
  function clearMarks() {
    dom.removeAttribute("data-grid-selection");
    for (const cell of addresses.keys()) {
      cell.removeAttribute("data-grid-selected");
      cell.removeAttribute("data-grid-edges");
    }
  }
  const drag = bindGridDrag(dom, grid.cell, slot => addresses.get(slot), () => getTarget().context,
    (anchor, head) => {
      const owner = current();
      if (!owner || composing(owner)) return false;
      const range = ownRange(owner);
      if (range?.kind === "cells" && range.head.row === head.row && range.head.column === head.column &&
          range.anchor.row === anchor.row && range.anchor.column === anchor.column) return true;
      return selectHtmlTableRange(view, owner.target, "cells", anchor, head);
    }, () => {
      const owner = current();
      if (owner && ownRange(owner)) clearHtmlTableRange(view, owner.target);
    }, onError);
  function refresh() {
    drag.refresh();
    if (destroyed) return;
    clearMarks();
    const owner = current();
    if (!owner) {
      addresses.clear();
      mappedTarget = null;
      suppressMouse = false;
      return;
    }
    if (mappedTarget !== owner.target || readOnly !== view.state.readOnly) {
      addresses.clear();
      suppressMouse = false;
      for (const origin of owner.table.anchors) {
        const cell = grid
          .cell(origin.row, origin.column)
          .dom.closest("td,th") as HTMLElement;
        addresses.set(cell, { row: origin.row, column: origin.column });
      }
      mappedTarget = owner.target;
      readOnly = view.state.readOnly;
    }
    const range = ownRange(owner),
      bounds = range ? htmlTableGridBounds(view.state)! : null;
    if (!range) suppressMouse = false;
    dom.toggleAttribute("data-grid-selection", !!range);
    if (!bounds) return;
    for (const [cell, address] of addresses) {
      const origin =
        owner.table.anchors[owner.table.slots[address.row][address.column]];
      presentTableGridCell(
        cell,
        bounds,
        origin.row,
        origin.column,
        origin.cell.rowSpan,
        origin.cell.columnSpan,
      );
    }
  }
  function pointerdown(raw: Event) {
    guard(() => {
      const event = raw as PointerEvent;
      if (
        !dom.isConnected ||
        event.defaultPrevented ||
        event.button !== 0 ||
        event.isPrimary === false ||
        !event.shiftKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        (event as PointerEvent & { isComposing?: boolean }).isComposing
      )
        return;
      const owner = current();
      if (!owner || composing(owner)) return;
      const node = event.target as Node | null;
      const element =
        node?.nodeType === 1 ? (node as Element) : node?.parentElement;
      const cell = element?.closest("td,th") as HTMLElement | null;
      const head = cell && addresses.get(cell);
      if (!head) return;
      const range = ownRange(owner),
        focus = htmlTableFocus(view.state);
      const anchor =
        range?.anchor ??
        (focus?.tableFrom === owner.table.table.syntax.from
          ? { row: focus.row, column: focus.column }
          : null);
      if (
        !anchor ||
        (!range && anchor.row === head.row && anchor.column === head.column) ||
        !selectHtmlTableRange(view, owner.target, "cells", anchor, head)
      )
        return;
      suppressMouse = true;
      event.preventDefault();
      event.stopPropagation();
      dom.focus({ preventScroll: true });
      document.getSelection()?.removeAllRanges();
      refresh();
    });
  }
  function mousedown(event: Event) {
    if (!suppressMouse) return;
    // Gecko can still issue the compatibility mouse event after pointerdown.
    event.preventDefault();
    event.stopPropagation();
  }
  function release() {
    suppressMouse = false;
  }
  function keydown(raw: Event) {
    guard(() => {
      const event = raw as KeyboardEvent;
      if (
        (event.target as Element | null)?.closest(
          ".paraflow-table-actions, .paraflow-table-toolbar",
        )
      )
        return;
      if (
        !dom.isConnected ||
        event.defaultPrevented ||
        event.isComposing ||
        !dom.contains(document.activeElement)
      )
        return;
      const owner = current();
      if (!owner || composing(owner)) return;
      if (event.altKey) {
        const move = tableTrackShortcut(event);
        const focus = htmlTableFocus(view.state);
        if (
          !move ||
          view.state.readOnly ||
          focus?.tableFrom !== owner.table.table.syntax.from
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        moveHtmlTableTracks(view, owner.target, move);
        return;
      }
      const key = event.key.toLowerCase();
      if (
        event.target === dom &&
        document.activeElement === dom &&
        (event.ctrlKey || event.metaKey) &&
        (key === "z" || key === "y")
      ) {
        event.preventDefault();
        event.stopPropagation();
        if (!view.state.readOnly)
          runTableHistory(view, key === "y" || event.shiftKey);
        return;
      }
      if (event.key !== "Escape" || event.ctrlKey || event.metaKey) return;
      const range = ownRange(owner);
      if (
        !range ||
        !grid.cell(range.anchor.row, range.anchor.column).focus(0, 0)
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      refresh();
    });
  }
  function focusin() {
    const range = htmlTableGridSelection(view.state);
    if (!range || dom.contains(document.activeElement)) return;
    // Focus may change while docView refreshes a widget. Dispatch after that update.
    queueMicrotask(() =>
      guard(() => {
        const owner = current();
        if (
          !dom.isConnected ||
          !owner ||
          composing(owner) ||
          dom.contains(document.activeElement) ||
          htmlTableGridSelection(view.state) !== range ||
          !ownRange(owner)
        )
          return;
        if (clearHtmlTableRange(view, owner.target)) refresh();
      }),
    );
  }
  dom.addEventListener("pointerdown", pointerdown, {
    capture: true,
    passive: false,
  });
  dom.addEventListener("mousedown", mousedown, {
    capture: true,
    passive: false,
  });
  dom.addEventListener("keydown", keydown, true);
  document.addEventListener("pointerup", release);
  document.addEventListener("pointercancel", release);
  document.addEventListener("focusin", focusin);
  return {
    refresh,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      drag.destroy();
      suppressMouse = false;
      clearMarks();
      addresses.clear();
      mappedTarget = null;
      dom.removeEventListener("pointerdown", pointerdown, true);
      dom.removeEventListener("mousedown", mousedown, true);
      dom.removeEventListener("keydown", keydown, true);
      document.removeEventListener("pointerup", release);
      document.removeEventListener("pointercancel", release);
      document.removeEventListener("focusin", focusin);
      if (previousTabIndex === null) dom.removeAttribute("tabindex");
      else dom.setAttribute("tabindex", previousTabIndex);
    },
  };
}
