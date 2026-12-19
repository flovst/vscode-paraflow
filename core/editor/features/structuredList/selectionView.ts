import type { Extension, SelectionRange } from "@codemirror/state";
import {
  Direction,
  EditorView,
  RectangleMarker,
  layer,
} from "@codemirror/view";
import { codeBlockScrollChanged } from "../codeBlock/presentation";

const projectedGapRows =
  ".paraflow-list-blank-gap-head, .paraflow-list-blank-folded, .paraflow-paragraph-gap-head, .paraflow-paragraph-folded, .paraflow-thematic-break-line";
const selectionClass = "paraflow-list-selection";
const layerClass = "paraflow-list-selection-layer";
const markerClass = "cm-selectionBackground";
type PaintRect = { left: number; top: number; width: number; height: number };

function appendTextRects(
  root: HTMLElement,
  range: Range,
  append: (rect: DOMRect) => void,
  offsets: (text: Text) => readonly [number, number],
) {
  const walker = root.ownerDocument!.createTreeWalker(root, 4);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    const [from, to] = offsets(text);
    if (from >= to) continue;
    range.setStart(text, from);
    range.setEnd(text, to);
    for (const rect of range.getClientRects() ?? [])
      if (rect.width > 0 && rect.height > 0) append(rect);
  }
}

function lineRects(
  view: EditorView,
  selections: readonly SelectionRange[],
  range: Range,
  rects: PaintRect[],
) {
  for (const line of view.contentDOM.querySelectorAll<HTMLElement>(
    ":scope > .cm-line",
  )) {
    if (line.matches(projectedGapRows)) continue;
    const start = view.posAtDOM(line);
    const end = view.posAtDOM(line, line.childNodes.length);
    // The source newline is copied, but has no glyph in LivePreview.
    const overlaps = selections.filter(
      ({ from, to }) => from < end && to > start,
    );
    if (!overlaps.length) continue;
    for (const selection of overlaps) {
      appendTextRects(
        line,
        range,
        (rect) => rects.push(rect),
        (text) => {
          const widget = text.parentElement?.closest(
            '[contenteditable="false"]',
          );
          if (widget && line.contains(widget)) return [0, 0];
          const from = view.posAtDOM(text, 0);
          const to = view.posAtDOM(text, text.length);
          if (to - from !== text.length) return [0, 0];
          return [
            Math.max(0, selection.from - from),
            Math.min(text.length, selection.to - from),
          ];
        },
      );
    }
  }
}

function widgetSource(
  view: EditorView,
  widget: HTMLElement,
): { from: number; to: number } {
  const parent = widget.parentNode!;
  const index = Array.from(parent.childNodes).indexOf(widget);
  return {
    from: view.posAtDOM(parent, index),
    to: view.posAtDOM(parent, index + 1),
  };
}

function widgetRects(
  view: EditorView,
  selections: readonly SelectionRange[],
  range: Range,
  rects: PaintRect[],
) {
  // Document selection can span a whole table. Cell and grid selections use
  // their own views and source mapping.
  const tables = view.contentDOM.querySelectorAll(
    ":scope > :is(.paraflow-table-block, .paraflow-html-table)",
  ) as NodeListOf<HTMLElement>;
  for (const table of tables) {
    if (
      table.matches("[data-grid-selection]") ||
      table.querySelector("[data-grid-selection]")
    )
      continue;
    const { from, to } = widgetSource(view, table);
    if (
      from >= to ||
      !selections.some((range) => range.from <= from && range.to >= to)
    )
      continue;
    const tableViewport =
      (table.querySelector(
        ".paraflow-markdown-table",
      ) as HTMLElement | null) ?? table;
    const viewport = tableViewport.getBoundingClientRect();
    const appendClipped = (rect: DOMRect) => {
      const left = Math.max(rect.left, viewport.left);
      const right = Math.min(rect.right, viewport.right);
      if (right > left)
        rects.push({
          left,
          top: rect.top,
          width: right - left,
          height: rect.height,
        });
    };
    const cells = table.querySelectorAll("td, th") as NodeListOf<HTMLElement>;
    for (const cell of cells)
      appendTextRects(cell, range, appendClipped, (text) => [0, text.length]);
  }

  for (const block of view.contentDOM.querySelectorAll<HTMLElement>(
    ":scope > .paraflow-html-block",
  )) {
    const { from, to } = widgetSource(view, block);
    if (
      from < to &&
      selections.some((range) => range.from <= from && range.to >= to)
    )
      appendTextRects(
        block,
        range,
        (rect) => rects.push(rect),
        (text) => [0, text.length],
      );
  }

  for (const preview of view.contentDOM.querySelectorAll<HTMLElement>(
    ".paraflow-math-render:not(.paraflow-math-companion), .paraflow-mermaid-live",
  )) {
    const { from, to } = widgetSource(view, preview);
    if (
      from >= to ||
      !selections.some((range) => range.from < to && range.to > from)
    )
      continue;
    // KaTeX makes display containers full-width. Its visual boxes include the
    // fraction and radical rules, and may extend past a horizontally scrolled panel.
    const viewport = preview.getBoundingClientRect();
    for (const body of preview.querySelectorAll(
      ":scope > .katex, .katex-display > .katex > .katex-html > :is(.base, .tag), .paraflow-math-error:not(.katex-display) > .katex, .paraflow-math-error-source, :scope > img",
    )) {
      const rect = body.getBoundingClientRect();
      const left = Math.max(rect.left, viewport.left);
      const right = Math.min(rect.right, viewport.right);
      if (right > left && rect.height > 0)
        rects.push({
          left,
          top: rect.top,
          width: right - left,
          height: rect.height,
        });
    }
  }
}

function markers(view: EditorView): readonly RectangleMarker[] {
  const selections = view.state.selection.ranges.filter(({ empty }) => !empty);
  if (!selections.length) return [];
  const scroll = view.scrollDOM.getBoundingClientRect();
  const left =
    (view.textDirection === Direction.LTR
      ? scroll.left
      : scroll.right - view.scrollDOM.clientWidth * view.scaleX) -
    view.scrollDOM.scrollLeft * view.scaleX;
  const top = scroll.top - view.scrollDOM.scrollTop * view.scaleY;
  const range = view.dom.ownerDocument!.createRange();
  const rects: PaintRect[] = [];
  lineRects(view, selections, range, rects);
  widgetRects(view, selections, range, rects);
  return rects.map(
    (rect) =>
      new RectangleMarker(
        markerClass,
        rect.left - left,
        rect.top - top,
        rect.width,
        rect.height,
      ),
  );
}

export function createListSelectionViewExtension(): Extension {
  return [
    EditorView.editorAttributes.of((view) => ({
      class: view.state.selection.ranges.some(({ empty }) => !empty)
        ? selectionClass
        : "",
    })),
    layer({
      above: true,
      class: layerClass,
      mount: (dom) => dom.classList.add("cm-selectionLayer"),
      update: (update) =>
        update.selectionSet ||
        update.docChanged ||
        update.viewportChanged ||
        update.geometryChanged ||
        codeBlockScrollChanged(update),
      markers,
    }),
    EditorView.baseTheme({
      [`.${layerClass}`]: { pointerEvents: "none" },
      [`&.${selectionClass} > .cm-scroller > .cm-selectionLayer:not(.${layerClass}) .${markerClass}`]:
        { display: "none" },
      [`&.${selectionClass} > .cm-scroller > .${layerClass} .${markerClass}`]: {
        backgroundColor:
          "color-mix(in srgb, var(--paraflow-foreground, CanvasText) 12%, transparent)",
      },
      [`&.cm-focused.${selectionClass} > .cm-scroller > .${layerClass} .${markerClass}`]:
        {
          backgroundColor:
            "color-mix(in srgb, var(--paraflow-foreground, CanvasText) 20%, transparent)",
        },
    }),
  ];
}
