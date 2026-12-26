import type { CellRect } from "./cellGeometry";
import type { TableEdgeTrack } from "./edgeGeometry";

export function tableViewport(wrapper: HTMLElement, table: HTMLTableElement) {
  const window = wrapper.ownerDocument.defaultView!;
  const clip = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  let zoom = 1;
  for (let el: Element | null = wrapper; el; el = el.parentElement) {
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    zoom *= parseFloat(style.getPropertyValue("zoom")) || 1;
    if (el === wrapper || /auto|scroll|hidden|clip/.test(style.overflowX)) {
      clip.left = Math.max(clip.left, rect.left);
      clip.right = Math.min(clip.right, rect.right);
    }
    if (el === wrapper || /auto|scroll|hidden|clip/.test(style.overflowY)) {
      clip.top = Math.max(clip.top, rect.top);
      clip.bottom = Math.min(clip.bottom, rect.bottom);
    }
  }
  return {
    table: table.getBoundingClientRect(),
    clip,
    em: parseFloat(window.getComputedStyle(wrapper).fontSize) * zoom,
  };
}

interface Viewport {
  table: CellRect;
  clip: CellRect;
}

export function createTableDragPreview(
  source: HTMLTableElement,
  axis: "row" | "column",
  start: TableEdgeTrack,
  end: TableEdgeTrack,
  origin: { x: number; y: number },
) {
  const document = source.ownerDocument;
  const window = document.defaultView!;
  const row = axis === "row";
  const viewport = document.createElement("div");
  const strip = document.createElement("div");
  const marker = document.createElement("div");
  const html = source.closest(".paraflow-html-table");
  strip.dataset[html ? "htmlTableDragPreview" : "tableDragPreview"] = "";
  marker.dataset[html ? "htmlTableDropMarker" : "tableDropMarker"] = "";
  for (const element of [viewport, marker]) {
    element.setAttribute("inert", "");
    element.setAttribute("aria-hidden", "true");
    Object.assign(element.style, {
      position: "fixed", pointerEvents: "none", zIndex: "1001",
      left: "0", top: "0", width: "100px", height: "100px",
    });
  }
  viewport.style.overflow = "hidden";
  marker.style.background = "Highlight";
  marker.hidden = true;

  // Keep the original grid intact so rowspans, colspans and wrapping keep
  // their measured positions. Only the selected band is visible.
  const table = source.getBoundingClientRect();
  const snapshot = source.cloneNode(true) as HTMLTableElement;
  for (const button of snapshot.querySelectorAll("button")) button.remove();
  for (const input of snapshot.querySelectorAll("[contenteditable]"))
    input.setAttribute("contenteditable", "false");
  for (const element of snapshot.querySelectorAll("[id]")) element.removeAttribute("id");
  const text = window.getComputedStyle(source);
  if (source.tHead && snapshot.tHead)
    snapshot.tHead.style.backgroundColor = window.getComputedStyle(source.tHead).backgroundColor;
  for (const [index, tr] of [...snapshot.rows].entries()) {
    tr.style.backgroundColor = window.getComputedStyle(source.rows[index]).backgroundColor;
  }
  document.body.append(viewport, marker);
  // Fixed overlays inherit the page zoom, which may differ from the editor's.
  const base = viewport.getBoundingClientRect();
  const px = (v: number) => `${v * 100 / base.width}px`;
  const span = end.end - start.start;
  Object.assign(strip.style, {
    position: "absolute", overflow: "hidden", opacity: ".96",
    background: "color-mix(in srgb, Highlight 9%, var(--paraflow-background, Canvas))",
    boxShadow: "0 2px 6px #0003", outline: "1px solid Highlight",
    width: px(row ? table.width : span), height: px(row ? span : table.height),
  });
  Object.assign(snapshot.style, {
    position: "absolute", margin: "0", width: px(table.width),
    left: px(row ? 0 : table.left - start.start),
    top: px(row ? table.top - start.start : 0),
    color: text.color, fontFamily: text.fontFamily, fontSize: text.fontSize, lineHeight: text.lineHeight,
  });
  strip.append(snapshot);
  viewport.append(strip);

  return {
    move(event: PointerEvent, { table, clip }: Viewport, coordinate?: number) {
      const left = Math.max(table.left, clip.left);
      const top = Math.max(table.top, clip.top);
      const width = Math.min(table.right, clip.right) - left;
      const height = Math.min(table.bottom, clip.bottom) - top;
      viewport.hidden = width <= 0 || height <= 0;
      Object.assign(viewport.style, {
        left: px(left - base.left), top: px(top - base.top),
        width: px(width), height: px(height),
      });
      const x = row ? table.left : start.start + event.clientX - origin.x;
      const y = row ? start.start + event.clientY - origin.y : table.top;
      strip.style.transform = `translate3d(${px(x - left)}, ${px(y - top)}, 0)`;
      marker.hidden = viewport.hidden || coordinate === undefined;
      if (coordinate !== undefined) {
        Object.assign(marker.style, {
          left: px((row ? left : coordinate) - base.left),
          top: px((row ? coordinate : top) - base.top),
          width: px(row ? width : 2), height: px(row ? 2 : height),
        });
      }
    },
    destroy() {
      viewport.remove();
      marker.remove();
    },
  };
}
