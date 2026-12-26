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
import { tableEdgeDestination, tableEdgeHit, type TableEdgeTrack } from "./edgeGeometry";
import { createTableDragPreview, tableViewport } from "./edgePreview";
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
    start: TableEdgeTrack;
    end: TableEdgeTrack;
    preview?: ReturnType<typeof createTableDragPreview>;
    origin: { x: number; y: number };
    moved: boolean;
  } | null = null;
  function cancel() {
    const drag = gesture;
    gesture = null;
    drag?.preview?.destroy();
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
    return {
      ...tableViewport(wrapper, table),
      tracks: htmlTableEdgeTracks(
        owner.content.grid,
        [...table.rows].map((row) => row.getBoundingClientRect()),
        owner.content.grid.anchors.map((origin) =>
          grid
            .cell(origin.row, origin.column)
            .dom.parentElement!.getBoundingClientRect(),
        ),
      ),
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
    g: ReturnType<typeof geometry>,
  ) {
    const drag = gesture!,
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
      ? { ...destination, action, plan }
      : null;
  }
  function consume(event: Event) {
    event.preventDefault();
    event.stopImmediatePropagation();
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
      gesture = {
        owner: owner.target,
        selection: view.state.selection,
        focus: htmlTableFocus(view.state),
        range,
        pointer: event.pointerId,
        axis: edge.axis,
        first,
        last,
        start,
        end,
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
      const g = geometry(owner!);
      const destination = drop(event, owner!, g);
      drag.moved ||=
        Math.hypot(
          event.clientX - drag.origin.x,
          event.clientY - drag.origin.y,
        ) > 3;
      if (drag.moved) {
        drag.preview ??= createTableDragPreview(
          wrapper.querySelector("table")!, drag.axis, drag.start, drag.end, drag.origin,
        );
        drag.preview.move(event, g, destination?.coordinate);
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
            ? drop(event, owner, geometry(owner))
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
