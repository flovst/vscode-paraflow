import type { EditorView } from "@codemirror/view";
import { tableEdgeDestination, tableEdgeHit } from "./edgeGeometry";
import type { CellRect } from "./cellGeometry";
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
  const cssZoom = (element: Element) =>
    parseFloat(window.getComputedStyle(element)!.getPropertyValue("zoom")) || 1;
  const overlayScale = () =>
    cssZoom(document.body!) * cssZoom(document.documentElement!);
  let composing = false;
  let gesture: {
    owner: TableTarget;
    pointer: number;
    axis: "row" | "column";
    first: number;
    last: number;
    preview: HTMLElement;
    snapshot: HTMLTableElement;
    box: CellRect;
    origin: { x: number; y: number };
    moved: boolean;
    table: CellRect;
    marker: HTMLElement;
  } | null = null;
  const cursor = wrapper.style.cursor;
  const stop = () => {
    const drag = gesture;
    gesture = null;
    drag?.preview.remove();
    drag?.marker.remove();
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
    let zoom = 1;
    const clip = {
      left: 0,
      top: 0,
      right: window.innerWidth,
      bottom: window.innerHeight,
    };
    for (
      let element: Element | null = wrapper;
      element;
      element = element.parentElement
    ) {
      const rect = element.getBoundingClientRect();
      const style = window.getComputedStyle(element)!;
      const scale = parseFloat(style.getPropertyValue("zoom")) || 1;
      zoom *= scale;
      if (
        element === wrapper ||
        /auto|scroll|hidden|clip/.test(style.overflowX)
      ) {
        clip.left = Math.max(clip.left, rect.left);
        clip.right = Math.min(clip.right, rect.right);
      }
      if (
        element === wrapper ||
        /auto|scroll|hidden|clip/.test(style.overflowY)
      ) {
        clip.top = Math.max(clip.top, rect.top);
        clip.bottom = Math.min(clip.bottom, rect.bottom);
      }
    }
    const tableRect = table.getBoundingClientRect();
    return {
      table: tableRect,
      clip,
      rows: [...table.rows].map((row) => {
        const rect = row.getBoundingClientRect();
        return {
          left: tableRect.left,
          right: tableRect.right,
          top: rect.top,
          bottom: rect.bottom,
        };
      }),
      columns: [...table.rows[0].children].map((cell) => {
        const rect = cell.getBoundingClientRect();
        return {
          left: rect.left,
          right: rect.right,
          top: tableRect.top,
          bottom: tableRect.bottom,
        };
      }),
      em: parseFloat(window.getComputedStyle(wrapper)!.fontSize) * zoom,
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
      g.rows,
      g.columns,
      event.clientX,
      event.clientY,
      g.em,
    );
  };
  const placePreview = (
    event: PointerEvent,
    g: ReturnType<typeof geometry>,
  ) => {
    const { preview, snapshot, box, axis, table, origin } = gesture!;
    const scale = overlayScale();
    const px = (length: number) => `${length / scale}px`;
    const left = Math.max(g.clip.left, g.table.left);
    const top = Math.max(g.clip.top, g.table.top);
    const right = Math.min(g.clip.right, g.table.right);
    const bottom = Math.min(g.clip.bottom, g.table.bottom);
    preview.hidden = right <= left || bottom <= top;
    Object.assign(preview.style, {
      left: px(left),
      top: px(top),
      width: px(Math.max(0, right - left)),
      height: px(Math.max(0, bottom - top)),
    });
    snapshot.style.left = px(
      box.left -
        left +
        (axis === "column"
          ? event.clientX - origin.x
          : g.table.left - table.left),
    );
    snapshot.style.top = px(
      box.top -
        top +
        (axis === "row" ? event.clientY - origin.y : g.table.top - table.top),
    );
  };
  const destination = (
    event: PointerEvent,
    g: ReturnType<typeof geometry>,
  ): { index: number; tracks: readonly CellRect[] } | null => {
    const drag = gesture!;
    if (
      event.clientX < g.clip.left ||
      event.clientX > g.clip.right ||
      event.clientY < g.clip.top ||
      event.clientY > g.clip.bottom
    )
      return null;
    const tracks = drag.axis === "row" ? g.rows : g.columns;
    const x =
      drag.axis === "row" && event.clientX >= g.table.left - g.em * 0.35
        ? Math.max(g.table.left, event.clientX)
        : event.clientX;
    const y =
      drag.axis === "column" && event.clientY >= g.table.top - g.em * 0.35
        ? Math.max(g.table.top, event.clientY)
        : event.clientY;
    const index = tableEdgeDestination(
      tracks,
      drag.axis,
      drag.first,
      drag.last,
      x,
      y,
    );
    return index === null ? null : { index, tracks };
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
        : edge.index;
      const last = bounds
        ? edge.axis === "row"
          ? bounds.bottom
          : bounds.right
        : edge.index;
      const selected = edge.index >= first && edge.index <= last;
      const preview = document.createElement("div"),
        marker = document.createElement("div");
      preview.dataset.tableDragPreview = "";
      preview.setAttribute("inert", "");
      marker.dataset.tableDropMarker = "";
      for (const element of [preview, marker]) {
        element.setAttribute("aria-hidden", "true");
        element.style.position = "fixed";
        element.style.pointerEvents = "none";
        element.style.zIndex = "1001";
      }
      preview.style.overflow = "hidden";
      const clone = table.cloneNode(true) as HTMLTableElement;
      clone
        .querySelectorAll<HTMLButtonElement>("button")
        .forEach((button: HTMLButtonElement) => button.remove());
      clone
        .querySelectorAll<HTMLElement>("[contenteditable]")
        .forEach((element: HTMLElement) =>
          element.setAttribute("contenteditable", "false"),
        );
      const from = selected ? first : edge.index,
        to = selected ? last : edge.index;
      const rows = edge.axis === "row" ? g.rows.slice(from, to + 1) : g.rows;
      const columns =
        edge.axis === "column" ? g.columns.slice(from, to + 1) : g.columns;
      const box = {
        left: columns[0].left,
        top: rows[0].top,
        right: columns.at(-1)!.right,
        bottom: rows.at(-1)!.bottom,
      };
      const width = box.right - box.left;
      const scale = overlayScale();
      const sourceStyle = window.getComputedStyle(table)!;
      Object.assign(clone.style, {
        position: "absolute",
        opacity: ".75",
        margin: "0",
        width: `${width / scale}px`,
        minWidth: "0",
        height: `${(box.bottom - box.top) / scale}px`,
        tableLayout: "fixed",
        background: "var(--paraflow-background, Canvas)",
        color: sourceStyle.color,
        fontFamily: sourceStyle.fontFamily,
        fontSize: sourceStyle.fontSize,
        lineHeight: sourceStyle.lineHeight,
      });
      const columnGroup = document.createElement("colgroup");
      for (const column of columns) {
        const col = document.createElement("col");
        col.style.width = `${((column.right - column.left) / width) * 100}%`;
        columnGroup.append(col);
      }
      clone.prepend(columnGroup);
      const sourceRows = [...table.rows];
      [...clone.querySelectorAll("tr")].forEach((row, index) => {
        if (edge.axis === "row" && (index < from || index > to)) {
          row.remove();
          return;
        }
        const track = g.rows[index];
        const { backgroundColor } = window.getComputedStyle(sourceRows[index])!;
        row.style.backgroundColor =
          row.parentElement!.tagName === "THEAD"
            ? window.getComputedStyle(table.tHead!)!.backgroundColor
            : backgroundColor;
        row.style.height = `${(track.bottom - track.top) / scale}px`;
        if (edge.axis === "column")
          [...row.cells].forEach((cell, column) => {
            if (column < from || column > to) cell.remove();
          });
      });
      preview.append(clone);
      document.body!.append(preview, marker);
      gesture = {
        owner,
        pointer: event.pointerId,
        axis: edge.axis,
        first: from,
        last: to,
        preview,
        snapshot: clone,
        box,
        origin: { x: event.clientX, y: event.clientY },
        moved: false,
        table: g.table,
        marker,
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
      placePreview(event, g);
      marker.hidden = true;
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
      drag.marker.hidden = !drop || drop.index === drag.first;
      if (drop) {
        const gap =
          drop.index <= drag.first
            ? drop.index
            : drop.index + drag.last - drag.first + 1;
        const first = drop.tracks[0],
          last = drop.tracks.at(-1)!;
        const coordinate =
          gap === drop.tracks.length
            ? drag.axis === "row"
              ? last.bottom
              : last.right
            : drag.axis === "row"
              ? drop.tracks[gap].top
              : drop.tracks[gap].left;
        Object.assign(drag.marker.style, {
          left: `${drag.axis === "row" ? first.left : coordinate}px`,
          top: `${drag.axis === "row" ? coordinate : first.top}px`,
          width: `${drag.axis === "row" ? first.right - first.left : 2}px`,
          height: `${drag.axis === "row" ? 2 : g.table.bottom - first.top}px`,
          background: "Highlight",
        });
      }
      placePreview(event, g);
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
      if (!drop || drop.index === drag.first) return;
      if (
        runTableAction(view, drag.owner, {
          kind: "reorder",
          axis: drag.axis,
          first: drag.first,
          last: drag.last,
          destination: drop.index,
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
