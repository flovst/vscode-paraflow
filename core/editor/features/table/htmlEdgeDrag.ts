import type { EditorView } from "@codemirror/view";
import { Text } from "@codemirror/state";
import type { HtmlTableView } from "./htmlTableView";
import { runHtmlTableAction, type HtmlTableTarget } from "./htmlTransaction";
import { htmlTableContext } from "./htmlContext";
import {
  htmlTableFocus,
  htmlTableGridBounds,
  htmlTableGridSelection,
} from "./htmlState";
import { tableEdgeDestination, tableEdgeHit } from "./edgeGeometry";
import { htmlTableEdgeTracks } from "./htmlEdgeGeometry";
import { planHtmlTableReorder } from "./htmlReorder";

export function createHtmlTableEdgeDrag(
  view: EditorView,
  grid: HtmlTableView,
  getTarget: () => HtmlTableTarget,
  onError: (error: unknown) => void,
): { refresh(): void; cancel(): void; destroy(): void } {
  const wrapper = grid.dom,
    document = wrapper.ownerDocument!,
    window = document.defaultView!,
    cursor = wrapper.style.cursor;
  let destroyed = false,
    composing = false;
  let gesture: {
    owner: HtmlTableTarget;
    selection: typeof view.state.selection;
    focus: ReturnType<typeof htmlTableFocus>;
    range: ReturnType<typeof htmlTableGridSelection>;
    pointer: number;
    axis: "row" | "column";
    first: number;
    last: number;
    preview: HTMLElement;
    marker: HTMLElement;
    origin: { x: number; y: number };
    moved: boolean;
  } | null = null;
  function cancel() {
    const drag = gesture;
    gesture = null;
    drag?.preview.remove();
    drag?.marker.remove();
    wrapper.style.cursor = cursor;
    if (drag && wrapper.hasPointerCapture(drag.pointer))
      wrapper.releasePointerCapture(drag.pointer);
  }
  function guard(action: () => void) {
    try {
      action();
    } catch (error) {
      cancel();
      onError(error);
    }
  }
  function current() {
    if (
      destroyed ||
      !wrapper.isConnected ||
      wrapper.ownerDocument !== document ||
      view.dom.ownerDocument !== document ||
      view.state.readOnly ||
      view.composing ||
      composing
    )
      return null;
    const target = getTarget();
    if (
      target.context !== htmlTableContext(view.state) ||
      target.context.source !== view.state.doc
    )
      return null;
    const entry = target.context.tables[target.table];
    if (
      entry?.kind !== "table" ||
      entry.content.grid.anchors.some(
        (origin) => grid.cell(origin.row, origin.column).composing,
      )
    )
      return null;
    return { target, content: entry.content };
  }
  function refresh() {
    guard(() => {
      const owner = current();
      if (
        !owner ||
        (gesture &&
          (gesture.owner.context !== owner.target.context ||
            gesture.owner.table !== owner.target.table ||
            gesture.selection !== view.state.selection ||
            gesture.focus !== htmlTableFocus(view.state) ||
            gesture.range !== htmlTableGridSelection(view.state)))
      )
        cancel();
    });
  }
  function geometry(owner: NonNullable<ReturnType<typeof current>>) {
    const table = wrapper.querySelector("table")!;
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
      const rect = element.getBoundingClientRect(),
        style = window.getComputedStyle(element)!,
        scale = parseFloat(style.getPropertyValue("zoom"));
      if (Number.isFinite(scale)) zoom *= scale;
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
    return {
      table: table.getBoundingClientRect(),
      clip,
      tracks: htmlTableEdgeTracks(
        owner.content.grid,
        [...table.rows].map((row) => row.getBoundingClientRect()),
        owner.content.grid.anchors.map((origin) =>
          grid
            .cell(origin.row, origin.column)
            .dom.parentElement!.getBoundingClientRect(),
        ),
      ),
      em: parseFloat(window.getComputedStyle(wrapper)!.fontSize) * zoom,
    };
  }
  function allowed(event: PointerEvent) {
    const node = event.target as Node | null,
      element = node?.nodeType === 1 ? (node as Element) : node?.parentElement;
    return (
      !event.defaultPrevented &&
      event.pointerType === "mouse" &&
      event.isPrimary !== false &&
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !(event as PointerEvent & { isComposing?: boolean }).isComposing &&
      !!element &&
      wrapper.contains(element) &&
      element.closest(".paraflow-html-table") === wrapper &&
      !wrapper.contains(
        element.closest(
          "button,input,select,textarea,summary,.paraflow-html-table-actions,td,th,a,.cm-editor,[contenteditable=true]",
        ),
      )
    );
  }
  function hit(event: PointerEvent, g: ReturnType<typeof geometry>) {
    return tableEdgeHit(
      g.table,
      g.clip,
      g.tracks,
      event.clientX,
      event.clientY,
      g.em,
    );
  }
  function drop(
    event: PointerEvent,
    owner: NonNullable<ReturnType<typeof current>>,
  ) {
    const drag = gesture!,
      g = geometry(owner),
      tracks = drag.axis === "row" ? g.tracks.rows : g.tracks.columns;
    if (!tracks) return null;
    const destination = tableEdgeDestination(
      g.table,
      g.clip,
      tracks,
      drag.axis,
      drag.first,
      drag.last,
      event.clientX,
      event.clientY,
      g.em,
    );
    if (!destination) return null;
    const action = {
      kind: "reorder",
      axis: drag.axis,
      first: drag.first,
      last: drag.last,
      destination: destination.destination,
    } as const;
    const plan = planHtmlTableReorder(owner.content, action);
    return plan.kind === "change"
      ? { ...destination, action, plan, geometry: g }
      : null;
  }
  function consume(event: Event) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  function placeOverlay(
    element: HTMLElement,
    left: number,
    top: number,
    width: number,
    height: number,
  ) {
    Object.assign(element.style, {
      left: "0px",
      top: "0px",
      width: "100px",
      height: "100px",
    });
    // Measure the fixed coordinate space; computed zoom can be quantized.
    const origin = element.getBoundingClientRect(),
      scaleX = origin.width / 100,
      scaleY = origin.height / 100;
    Object.assign(element.style, {
      left: `${(left - origin.left) / scaleX}px`,
      top: `${(top - origin.top) / scaleY}px`,
      width: `${width / scaleX}px`,
      height: `${height / scaleY}px`,
    });
  }
  function down(event: PointerEvent) {
    guard(() => {
      if (gesture || event.button !== 0 || !allowed(event)) return;
      const owner = current();
      if (!owner) return;
      const g = geometry(owner),
        edge = hit(event, g);
      if (!edge) return;
      const range = htmlTableGridSelection(view.state),
        bounds =
          range?.tableFrom === owner.content.grid.table.syntax.from &&
          range.kind === (edge.axis === "row" ? "rows" : "columns")
            ? htmlTableGridBounds(view.state)
            : null;
      let { first, last } = edge;
      if (bounds) {
        const start = edge.axis === "row" ? bounds.top : bounds.left,
          end = edge.axis === "row" ? bounds.bottom : bounds.right;
        if (first >= start && last <= end) {
          first = start;
          last = end;
        }
      }
      const tracks = (edge.axis === "row" ? g.tracks.rows : g.tracks.columns)!;
      const start = tracks.find((track) => track.first === first),
        end = tracks.find((track) => track.last === last);
      if (!start || !end) return;
      const preview = document.createElement("div"),
        marker = document.createElement("div");
      preview.dataset.htmlTableDragPreview = "";
      marker.dataset.htmlTableDropMarker = "";
      for (const element of [preview, marker]) {
        element.setAttribute("inert", "");
        element.setAttribute("aria-hidden", "true");
        Object.assign(element.style, {
          position: "fixed",
          pointerEvents: "none",
          zIndex: "1001",
          boxSizing: "border-box",
        });
      }
      const count = last - first + 1;
      preview.textContent = `${count} ${edge.axis}${count === 1 ? "" : "s"}`;
      const left = Math.max(
          g.clip.left,
          edge.axis === "row" ? g.table.left : start.start,
        ),
        right = Math.min(
          g.clip.right,
          edge.axis === "row" ? g.table.right : end.end,
        ),
        top = Math.max(
          g.clip.top,
          edge.axis === "row" ? start.start : g.table.top,
        ),
        bottom = Math.min(
          g.clip.bottom,
          edge.axis === "row" ? end.end : g.table.bottom,
        );
      Object.assign(preview.style, {
        outline: "2px solid Highlight",
        color: "CanvasText",
        background: "color-mix(in srgb, Highlight 12%, transparent)",
        overflow: "hidden",
      });
      marker.hidden = true;
      document.body!.append(preview, marker);
      gesture = {
        owner: owner.target,
        selection: view.state.selection,
        focus: htmlTableFocus(view.state),
        range,
        pointer: event.pointerId,
        axis: edge.axis,
        first,
        last,
        preview,
        marker,
        origin: { x: event.clientX, y: event.clientY },
        moved: false,
      };
      placeOverlay(preview, left, top, right - left, bottom - top);
      if (event.isTrusted) {
        try {
          wrapper.setPointerCapture(event.pointerId);
        } catch (error) {
          // Privileged Gecko can trust constructed events without an active pointer.
          if ((error as DOMException).name !== "NotFoundError") throw error;
        }
      }
      wrapper.style.cursor = edge.axis === "row" ? "ns-resize" : "ew-resize";
      consume(event);
    });
  }
  function move(event: PointerEvent) {
    guard(() => {
      if (gesture && gesture.pointer !== event.pointerId) return;
      refresh();
      const owner = current(),
        drag = gesture;
      if (!drag) {
        const edge =
          owner && allowed(event) ? hit(event, geometry(owner)) : null;
        wrapper.style.cursor = edge
          ? edge.axis === "row"
            ? "ns-resize"
            : "ew-resize"
          : cursor;
        return;
      }
      if (
        !(event.buttons & 1) ||
        event.shiftKey ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey
      ) {
        cancel();
        return;
      }
      const destination = drop(event, owner!);
      drag.moved ||=
        Math.hypot(
          event.clientX - drag.origin.x,
          event.clientY - drag.origin.y,
        ) > 3;
      drag.marker.hidden = !destination;
      if (destination) {
        const { table, clip } = destination.geometry,
          row = drag.axis === "row";
        const left = Math.max(table.left, clip.left),
          right = Math.min(table.right, clip.right),
          top = Math.max(table.top, clip.top),
          bottom = Math.min(table.bottom, clip.bottom);
        placeOverlay(
          drag.marker,
          row ? left : destination.coordinate,
          row ? destination.coordinate : top,
          row ? right - left : 2,
          row ? 2 : bottom - top,
        );
        drag.marker.style.background = "Highlight";
      }
      consume(event);
    });
  }
  function up(event: PointerEvent) {
    guard(() => {
      if (!gesture || gesture.pointer !== event.pointerId) return;
      refresh();
      const drag = gesture;
      if (!drag) return;
      const owner = current()!,
        destination =
          !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey
            ? drop(event, owner)
            : null;
      cancel();
      consume(event);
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
        grid.focusAtPoint(drag.origin.x, drag.origin.y);
        return;
      }
      if (!destination) return;
      const expected = view.state
        .changes({
          ...owner.content.grid.table.syntax,
          insert: Text.of(destination.plan.source.split("\n")),
        })
        .apply(view.state.doc);
      const result = runHtmlTableAction(view, drag.owner, destination.action);
      if (
        result.kind === "applied" &&
        view.state.doc.eq(expected) &&
        wrapper.isConnected
      ) {
        wrapper.focus({ preventScroll: true });
        document.getSelection()?.removeAllRanges();
      }
    });
  }
  function pointerCancel(event: PointerEvent) {
    if (gesture?.pointer === event.pointerId) guard(cancel);
  }
  function key(event: KeyboardEvent) {
    if (gesture && event.key === "Escape") {
      guard(cancel);
      consume(event);
    }
  }
  function focus() {
    if (gesture) guard(cancel);
  }
  function mouse(event: MouseEvent) {
    if (gesture && wrapper.contains(event.target as Node)) consume(event);
  }
  function start(event: CompositionEvent) {
    if (
      wrapper.contains(event.target as Node) ||
      view.dom.contains(event.target as Node)
    ) {
      composing = true;
      guard(cancel);
    }
  }
  function end(event: CompositionEvent) {
    if (
      wrapper.contains(event.target as Node) ||
      view.dom.contains(event.target as Node)
    )
      composing = false;
  }
  const listeners = [
    [document, "pointerdown", down],
    [document, "pointermove", move],
    [document, "pointerup", up],
    [document, "pointercancel", pointerCancel],
    [wrapper, "lostpointercapture", pointerCancel],
    [document, "keydown", key],
    [document, "focusin", focus],
    [document, "mousedown", mouse],
    [document, "mousemove", mouse],
    [document, "compositionstart", start],
    [document, "compositionend", end],
    [window, "blur", cancel],
  ] as const;
  for (const [target, type, listener] of listeners)
    target.addEventListener(type, listener as EventListener, true);
  return {
    refresh,
    cancel,
    destroy() {
      if (destroyed) return;
      cancel();
      destroyed = true;
      for (const [target, type, listener] of listeners)
        target.removeEventListener(type, listener as EventListener, true);
    },
  };
}
