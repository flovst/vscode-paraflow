import { StateEffect, StateField, type Extension } from "@codemirror/state";
import {
  ViewPlugin,
  showTooltip,
  tooltips,
  type EditorView,
  type Rect,
  type Tooltip,
} from "@codemirror/view";
import type { MathRange } from "../../../markdown/mathSource";
import { mathContext } from "./context";
import { mathPresentation, mathRenderDOM } from "./presentation";
import { mathRenders } from "./renders";

export function mathTooltipSpace(view: EditorView): Rect {
  const editor = view.dom.getBoundingClientRect(),
    scroll = view.scrollDOM.getBoundingClientRect();
  const window = view.dom.ownerDocument!.defaultView!;
  return {
    left: Math.max(0, editor.left, scroll.left),
    right: Math.min(window.innerWidth, editor.right, scroll.right),
    top: Math.max(0, editor.top, scroll.top),
    bottom: Math.min(window.innerHeight, editor.bottom, scroll.bottom),
  };
}
function visible(rect: Rect, space: Rect): boolean {
  return (
    rect.bottom > space.top &&
    rect.top < space.bottom &&
    rect.right >= space.left &&
    rect.left <= space.right
  );
}

function mathSourceAnchor(
  view: EditorView,
  source: MathRange,
  position: number,
): Rect | null {
  const space = mathTooltipSpace(view);
  const range = view.dom.ownerDocument!.createRange();
  const start = view.domAtPos(source.from);
  const end = view.domAtPos(source.to);
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset);
  const rects = Array.from(range.getClientRects() ?? []).filter(
    (rect) => rect.width > 0 && visible(rect, space),
  );
  if (!rects.length) {
    const caret = view.coordsAtPos(position);
    return caret && visible(caret, space) ? caret : null;
  }
  const left = Math.max(
    space.left,
    Math.min(...rects.map((rect) => rect.left)),
  );
  const right = Math.min(
    space.right,
    Math.max(...rects.map((rect) => rect.right)),
  );
  const center = (left + right) / 2;
  return {
    left: center,
    right: center,
    top: Math.max(space.top, Math.min(...rects.map((rect) => rect.top))),
    bottom: Math.min(
      space.bottom,
      Math.max(...rects.map((rect) => rect.bottom)),
    ),
  };
}

// CodeMirror hides positions outside its viewport.
const hiddenAnchor: Rect = { left: -1, right: -1, top: -1, bottom: -1 };

export function mathTooltipAt(view: EditorView): Tooltip | null {
  if (!view.hasFocus) return null;
  const model = mathContext(view.state);
  const active = view.state.field(mathPresentation).active;
  if (!model || !active.length) return null;
  const { head, anchor } = view.state.selection.main;
  for (const position of [head, anchor]) {
    const index = active.find((index) => {
      const expression = model.expressions[index];
      return (
        !expression.display &&
        expression.syntax.from <= position &&
        position <= expression.syntax.to
      );
    });
    if (index === undefined) continue;
    const source = model.expressions[index].syntax;
    let anchor = mathSourceAnchor(view, source, position);
    if (!anchor) return null;
    const space = mathTooltipSpace(view);
    return {
      pos: position,
      above: false,
      arrow: true,
      create() {
        const document = view.dom.ownerDocument!;
        const dom = document.createElement("div");
        const content = mathRenderDOM(
          document,
          mathRenders(view.state, model)[index],
          "paraflow-math-tooltip-content",
        );
        dom.className = "paraflow-math-tooltip";
        dom.dataset.mathSource = content.dataset.mathSource;
        dom.setAttribute("role", "tooltip");
        dom.append(content);
        dom.style.maxWidth = `min(40em, ${Math.max(0, space.right - space.left)}px)`;
        const preventFocus = (event: Event) => event.preventDefault();
        dom.addEventListener("mousedown", preventFocus);
        dom.addEventListener("pointerdown", preventFocus);
        return {
          dom,
          getCoords() {
            return (anchor =
              mathSourceAnchor(view, source, position) ?? hiddenAnchor);
          },
          positioned(available: Rect) {
            const space = mathTooltipSpace(view);
            const leftEdge = Math.max(available.left, space.left);
            const rightEdge = Math.min(available.right, space.right);
            const scale = view.scaleX;
            dom.style.maxWidth = `min(40em, ${Math.max(0, rightEdge - leftEdge) / scale}px)`;
            const rect = dom.getBoundingClientRect();
            const width = rect.right - rect.left;
            const center = anchor!.left;
            const left = Math.max(
              leftEdge,
              Math.min(center - width / 2, rightEdge - width),
            );
            dom.style.left = `${parseFloat(dom.style.left) + (left - rect.left) / scale}px`;
            const arrow = dom.querySelector<HTMLElement>(".cm-tooltip-arrow")!;
            const inset = (center - left) / scale - arrow.offsetWidth / 2;
            arrow.style.left = `${Math.max(0, Math.min(inset, width / scale - arrow.offsetWidth))}px`;
          },
          destroy() {
            dom.removeEventListener("mousedown", preventFocus);
            dom.removeEventListener("pointerdown", preventFocus);
            dom.replaceChildren();
          },
        };
      },
    };
  }
  return null;
}
const setTooltip = StateEffect.define<Tooltip | null>();
const tooltip = StateField.define<Tooltip | null>({
  create: () => null,
  update(value, tr) {
    if (
      tr.docChanged ||
      tr.selection ||
      tr.reconfigured ||
      tr.startState.field(mathPresentation) !== tr.state.field(mathPresentation)
    )
      value = null;
    for (const effect of tr.effects)
      if (effect.is(setTooltip)) value = effect.value;
    return value;
  },
  provide: (field) => showTooltip.from(field),
});
export function createMathTooltipExtension(): Extension {
  return [
    tooltip,
    tooltips({ tooltipSpace: mathTooltipSpace }),
    ViewPlugin.fromClass(
      class {
        alive = true;
        constructor(readonly view: EditorView) {
          this.measure();
        }
        measure() {
          this.view.requestMeasure({
            key: this,
            read: () => ({
              state: this.view.state,
              // Source mode may have removed the plugin before this frame.
              value: this.alive ? mathTooltipAt(this.view) : null,
            }),
            write: ({ state, value }) => {
              // CodeMirror's measurement write phase is still updating the view.
              queueMicrotask(() => {
                if (
                  this.alive &&
                  this.view.state === state &&
                  (value !== null || state.field(tooltip) !== null)
                )
                  this.view.dispatch({ effects: setTooltip.of(value) });
              });
            },
          });
        }
        update(update: import("@codemirror/view").ViewUpdate) {
          if (
            update.docChanged ||
            update.selectionSet ||
            update.geometryChanged ||
            update.focusChanged ||
            update.startState.field(mathPresentation) !==
              update.state.field(mathPresentation)
          )
            this.measure();
        }
        destroy() {
          this.alive = false;
        }
      },
    ),
  ];
}
