import { Prec } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";
import { editorContentOptions } from "../contentOptions";
import { ownsEditorInputTarget } from "./exactPaste";

// Based on ParaFlow's selection drag policy. The host editor owns editable text.
export const selectedTextDrag = Prec.highest(
  ViewPlugin.fromClass(
    class {
      armed = false;
      private readonly disarm = () => {
        this.armed = false;
      };

      constructor(private readonly view: EditorView) {
        view.dom.ownerDocument!.addEventListener(
          "pointerup",
          this.disarm,
          true,
        );
        view.dom.ownerDocument!.addEventListener(
          "pointercancel",
          this.disarm,
          true,
        );
        view.dom.addEventListener("dragstart", this.captureDrag, true);
      }

      private readonly captureDrag = (raw: Event) => {
        if (!this.armed || !this.view.state.facet(editorContentOptions).disableSelectedTextDrag) return;
        const node = raw.target as Node;
        // Chromium starts a text drag on the Text node itself.
        const target = node.nodeType === 1 ? node as Element : node.parentElement;
        if (target?.closest('[draggable="true"], .cm-widget, .cm-widgetBuffer, [contenteditable="false"]')) return;
        raw.preventDefault();
        raw.stopPropagation();
        this.armed = false;
      };

      destroy() {
        this.view.dom.ownerDocument!.removeEventListener(
          "pointerup",
          this.disarm,
          true,
        );
        this.view.dom.ownerDocument!.removeEventListener(
          "pointercancel",
          this.disarm,
          true,
        );
        this.view.dom.removeEventListener("dragstart", this.captureDrag, true);
      }
    },
    {
      eventObservers: {
        mousedown(raw, view) {
          const event = raw as MouseEvent;
          this.armed = false;
          if (
            event.button !== 0 ||
            !view.state.facet(editorContentOptions).disableSelectedTextDrag ||
            !ownsEditorInputTarget(view, event.target) ||
            (event.target as Element).closest?.(
              '[draggable="true"], .cm-widget, .cm-widgetBuffer, [contenteditable="false"]',
            )
          )
            return;
          const position = view.posAtCoords({
            x: event.clientX,
            y: event.clientY,
          });
          if (position === null) return;
          this.armed = view.state.selection.ranges.some(
            (range) => range.from <= position && position < range.to,
          );
        },
        blur() {
          this.armed = false;
        },
        compositionstart() {
          this.armed = false;
        },
        dragend() {
          this.armed = false;
        },
      },
      eventHandlers: {
        dragstart(event, view) {
          const armed = this.armed;
          this.armed = false;
          if (
            !armed ||
            !view.state.facet(editorContentOptions).disableSelectedTextDrag
          )
            return false;
          event.preventDefault();
          event.stopPropagation();
          return true;
        },
      },
    },
  ),
);
