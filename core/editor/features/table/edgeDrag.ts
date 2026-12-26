import type { EditorView } from "@codemirror/view";
import { tableEdgeDestination, tableEdgeHit, type TableEdgeTrack } from "./edgeGeometry";
import { createTableDragPreview, tableViewport } from "./edgePreview";
import { runTableAction, type TableTarget } from "./transaction";
import { tableFocus, tableGridBounds, tableGridSelection } from "./state";

export function createTableEdgeDrag(
  view: EditorView,
  wrapper: HTMLElement,
  target: () => TableTarget,
  onError: (error: unknown) => void,
  onComplete: () => void,
  onBorderClick: (x: number, y: number) => void,
): { refresh(): void; cancel(): void; destroy(): void } {
  const document = wrapper.ownerDocument!;
  const window = document.defaultView!;
  const table = wrapper.querySelector("table")!;
  let composing = false;
  let gesture: {
    owner: TableTarget;
    pointer: number;
    axis: "row" | "column";
    first: number;
    last: number;
    start: TableEdgeTrack;
    end: TableEdgeTrack;
    preview?: ReturnType<typeof createTableDragPreview>;
    origin: { x: number; y: number };
    moved: boolean;
  } | null = null;
  const cursor = wrapper.style.cursor;
  const stop = () => {
    const drag = gesture;
    gesture = null;
    drag?.preview?.destroy();
    if (drag && wrapper.hasPointerCapture(drag.pointer))
      wrapper.releasePointerCapture(drag.pointer);
    wrapper.style.cursor = cursor;
  };
  const guard = (action: () => void) => {
    try {
      action();
    } catch (error) {
      stop();
      onError(error);
    }
  };
  const geometry = () => {
    return {
      ...tableViewport(wrapper, table),
      rows: [...table.rows].map((row, i) => {
        const { top, bottom } = row.getBoundingClientRect();
        return { first: i, last: i, start: top, end: bottom };
      }),
      columns: [...table.rows[0].children].map((cell, i) => {
        const { left, right } = cell.getBoundingClientRect();
        return { first: i, last: i, start: left, end: right };
      }),
    };
  };
  const current = () => {
    if (
      gesture &&
      (view.state.readOnly ||
        composing ||
        gesture.owner.model !== target().model ||
        gesture.owner.table !== target().table)
    )
      stop();
  };
  const hit = (event: PointerEvent, g: ReturnType<typeof geometry>) => {
    return tableEdgeHit(
      g.table,
      g.clip,
      g,
      event.clientX,
      event.clientY,
      g.em,
    );
  };
  const destination = (event: PointerEvent, g: ReturnType<typeof geometry>) => {
    const { axis, first, last } = gesture!;
    return tableEdgeDestination(
      g.table, g.clip, axis === "row" ? g.rows : g.columns,
      axis, first, last, event.clientX, event.clientY, g.em,
    );
  };
  const down = (event: PointerEvent) =>
    guard(() => {
      if (
        !wrapper.contains(event.target as Node) ||
        (event.target as Element).closest(
          "button,input,select,textarea,.paraflow-table-actions",
        ) ||
        event.pointerType !== "mouse" ||
        event.button !== 0 ||
        event.isPrimary === false ||
        event.shiftKey ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        view.state.readOnly ||
        composing
      )
        return;
      stop();
      const g = geometry();
      const edge = hit(event, g);
      if (!edge) return;
      const owner = target();
      const own =
        tableFocus(view.state)?.tableFrom ===
        owner.model.tables[owner.table].syntax.from;
      const selection = own ? tableGridSelection(view.state) : null;
      const bounds =
        selection?.kind === (edge.axis === "row" ? "rows" : "columns")
          ? tableGridBounds(view.state)
          : null;
      const first = bounds
        ? edge.axis === "row"
          ? bounds.top
          : bounds.left
        : edge.first;
      const last = bounds
        ? edge.axis === "row"
          ? bounds.bottom
          : bounds.right
        : edge.first;
      const selected = edge.first >= first && edge.first <= last;
      const from = selected ? first : edge.first,
        to = selected ? last : edge.first;
      const tracks = edge.axis === "row" ? g.rows : g.columns;
      gesture = {
        owner,
        pointer: event.pointerId,
        axis: edge.axis,
        first: from,
        last: to,
        start: tracks[from],
        end: tracks[to],
        origin: { x: event.clientX, y: event.clientY },
        moved: false,
      };
      if (event.isTrusted) {
        try {
          wrapper.setPointerCapture(event.pointerId);
        } catch (error) {
          // Privileged Gecko can trust constructed events without an active pointer.
          if ((error as DOMException).name !== "NotFoundError") throw error;
        }
      }
      wrapper.style.cursor = edge.axis === "row" ? "ns-resize" : "ew-resize";
      event.preventDefault();
      event.stopImmediatePropagation();
    });
  const move = (event: PointerEvent) =>
    guard(() => {
      current();
      const drag = gesture;
      if (!drag) {
        if (
          wrapper.contains(event.target as Node) &&
          !(event.target as Element).closest(
            "button,input,select,textarea,.paraflow-table-actions",
          ) &&
          !view.state.readOnly &&
          !composing
        ) {
          const edge = hit(event, geometry());
          wrapper.style.cursor = edge
            ? edge.axis === "row"
              ? "ns-resize"
              : "ew-resize"
            : cursor;
        } else wrapper.style.cursor = cursor;
        return;
      }
      if (event.pointerId !== drag.pointer) return;
      if (!(event.buttons & 1)) {
        stop();
        return;
      }
      drag.moved ||=
        Math.hypot(
          event.clientX - drag.origin.x,
          event.clientY - drag.origin.y,
        ) > 3;
      const g = geometry();
      const drop = destination(event, g);
      if (drag.moved) {
        drag.preview ??= createTableDragPreview(
          table, drag.axis, drag.start, drag.end, drag.origin,
        );
        drag.preview.move(event, g, drop?.coordinate);
      }
      event.preventDefault();
      event.stopImmediatePropagation();
    });
  const up = (event: PointerEvent) =>
    guard(() => {
      current();
      const drag = gesture;
      if (!drag || event.pointerId !== drag.pointer) return;
      const drop = destination(event, geometry());
      stop();
      event.preventDefault();
      event.stopImmediatePropagation();
      if (
        !drag.moved &&
        Math.hypot(
          event.clientX - drag.origin.x,
          event.clientY - drag.origin.y,
        ) <= 3 &&
        !event.shiftKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.metaKey
      ) {
        onBorderClick(drag.origin.x, drag.origin.y);
        return;
      }
      if (!drop) return;
      if (
        runTableAction(view, drag.owner, {
          kind: "reorder",
          axis: drag.axis,
          first: drag.first,
          last: drag.last,
          destination: drop.destination,
        })
      )
        onComplete();
    });
  const cancel = (event: PointerEvent) => {
    if (gesture?.pointer === event.pointerId) stop();
  };
  const key = (event: KeyboardEvent) => {
    if (gesture && event.key === "Escape") {
      stop();
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  const focus = (event: FocusEvent) => {
    if (gesture && !wrapper.contains(event.target as Node)) stop();
  };
  const mouse = (event: MouseEvent) => {
    if (gesture) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  const start = () => {
    composing = true;
    stop();
  };
  const end = () => {
    composing = false;
  };
  document.addEventListener("pointerdown", down, true);
  document.addEventListener("pointermove", move, true);
  document.addEventListener("pointerup", up, true);
  document.addEventListener("pointercancel", cancel, true);
  wrapper.addEventListener("lostpointercapture", cancel);
  document.addEventListener("keydown", key, true);
  document.addEventListener("focusin", focus, true);
  document.addEventListener("mousedown", mouse, true);
  document.addEventListener("mousemove", mouse, true);
  wrapper.addEventListener("compositionstart", start, true);
  wrapper.addEventListener("compositionend", end, true);
  window.addEventListener("blur", stop);
  return {
    refresh: current,
    cancel: stop,
    destroy() {
      stop();
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointercancel", cancel, true);
      wrapper.removeEventListener("lostpointercapture", cancel);
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("focusin", focus, true);
      document.removeEventListener("mousedown", mouse, true);
      document.removeEventListener("mousemove", mouse, true);
      wrapper.removeEventListener("compositionstart", start, true);
      wrapper.removeEventListener("compositionend", end, true);
      window.removeEventListener("blur", stop);
    },
  };
}
