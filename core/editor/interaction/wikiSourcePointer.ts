import {
  EditorSelection,
  StateEffect,
  type Extension,
} from "@codemirror/state";
import {
  EditorView,
  ViewPlugin,
  type MouseSelectionStyle,
  type ViewUpdate,
} from "@codemirror/view";
import {
  wikiSourcePosition,
  type WikiDisplayMap,
} from "../../preview/wikiLinks";

export interface WikiSourcePointerHit {
  readonly text: Text;
  readonly map: WikiDisplayMap;
}

export interface WikiSourcePointerDependencies {
  wikiAt(node: Node): WikiSourcePointerHit | null;
}

export const cancelWikiSourcePointer = StateEffect.define<void>();
const internalEvents = new WeakSet<Event>();

export function isWikiSourcePointerEvent(event: Event): boolean {
  return internalEvents.has(event);
}

function clickRange(view: EditorView, position: number, detail: number) {
  if (detail === 2)
    return view.state.wordAt(position) ?? EditorSelection.cursor(position);
  if (detail >= 3) {
    const line = view.state.doc.lineAt(position);
    return EditorSelection.range(
      line.from,
      line.to < view.state.doc.length ? line.to + 1 : line.to,
    );
  }
  return EditorSelection.cursor(position);
}

export function createWikiSourcePointerExtension(
  dependencies: WikiSourcePointerDependencies,
): Extension {
  const styles = new WeakMap<
    MouseEvent,
    { view: EditorView; style: MouseSelectionStyle }
  >();
  const plugin = ViewPlugin.define((view) => {
    const document = view.dom.ownerDocument!;
    const window = document.defaultView!;
    let alive = true;
    let active: { valid: boolean } | undefined;

    const cancel = () => {
      const gesture = active;
      if (!gesture) return;
      active = undefined;
      gesture.valid = false;
      // Public DOM release lets CM dispose its document listeners and autoscroll.
      const release = new window.MouseEvent("mouseup", {
        bubbles: true,
        cancelable: true,
        button: 0,
        buttons: 0,
      });
      internalEvents.add(release);
      document.dispatchEvent(release);
    };
    const down = (original: MouseEvent) => {
      if (isWikiSourcePointerEvent(original)) return;
      cancel();
      if (
        original.button !== 0 ||
        original.altKey ||
        view.composing ||
        view.compositionStarted ||
        !view.dom.isConnected ||
        view.dom.closest("[hidden]")
      )
        return;
      const target = original.target as Node;
      const element =
        target.nodeType === 1 ? (target as Element) : target.parentElement;
      if (
        element?.closest(
          '.cm-content, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]',
        ) !== view.contentDOM
      )
        return;
      const hit = dependencies.wikiAt(target);
      if (!hit || !view.contentDOM.contains(hit.text)) return;
      const point = document.caretPositionFromPoint(
        original.clientX,
        original.clientY,
      );
      if (!point || point.offsetNode !== hit.text) return;
      const raw = wikiSourcePosition(hit.map, point.offset, 1);
      const startSelection = view.state.selection;
      const startRange = clickRange(view, raw, original.detail);
      const origin = { x: original.clientX, y: original.clientY };
      const gesture = { valid: true };
      active = gesture;
      let dragged = false;
      const style: MouseSelectionStyle = {
        get(event, extend) {
          if (!gesture.valid) return view.state.selection;
          dragged ||=
            Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 4;
          const position = dragged
            ? (view.posAtCoords(
                { x: event.clientX, y: event.clientY },
                false,
              ) ?? raw)
            : raw;
          const range = clickRange(view, position, original.detail);
          if (extend)
            return startSelection.replaceRange(
              startSelection.main.extend(range.from, range.to),
            );
          const selected =
            position < raw
              ? EditorSelection.range(startRange.to, range.from)
              : position > raw
                ? EditorSelection.range(startRange.from, range.to)
                : startRange;
          return EditorSelection.create([selected]);
        },
        update(update) {
          if (
            update.docChanged ||
            update.transactions.some((transaction) => transaction.reconfigured)
          )
            cancel();
          return false;
        },
      };
      const replay = new window.MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
        button: 0,
        buttons: original.buttons,
        detail: original.detail,
        shiftKey: original.shiftKey,
        clientX: original.clientX,
        clientY: original.clientY,
        screenX: original.screenX,
        screenY: original.screenY,
      });
      internalEvents.add(replay);
      styles.set(replay, { view, style });
      original.preventDefault();
      original.stopImmediatePropagation();
      // Restore native selection before CM checks whether this starts a drag.
      view.focus();
      view.contentDOM.dispatchEvent(replay);
    };
    const up = (event: MouseEvent) => {
      if (event.button !== 0) return;
      const ending = active;
      // CM must finish the release before this style becomes inactive.
      queueMicrotask(() => {
        if (alive && active === ending) {
          if (ending) ending.valid = false;
          active = undefined;
        }
      });
    };
    const focusout = (event: FocusEvent) => {
      if (
        !(event.relatedTarget instanceof window.Node) ||
        !view.contentDOM.contains(event.relatedTarget as Node)
      )
        cancel();
    };
    view.contentDOM.addEventListener("mousedown", down, true);
    view.contentDOM.addEventListener("focusout", focusout);
    view.contentDOM.addEventListener("compositionstart", cancel, true);
    view.contentDOM.addEventListener("dragstart", cancel, true);
    document.addEventListener("mouseup", up);
    document.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
    return {
      update(update: ViewUpdate) {
        if (
          update.docChanged ||
          update.transactions.some(
            (transaction) =>
              transaction.reconfigured ||
              transaction.effects.some((effect) =>
                effect.is(cancelWikiSourcePointer),
              ),
          )
        )
          cancel();
      },
      destroy() {
        cancel();
        alive = false;
        view.contentDOM.removeEventListener("mousedown", down, true);
        view.contentDOM.removeEventListener("focusout", focusout);
        view.contentDOM.removeEventListener("compositionstart", cancel, true);
        view.contentDOM.removeEventListener("dragstart", cancel, true);
        document.removeEventListener("mouseup", up);
        document.removeEventListener("pointercancel", cancel);
        window.removeEventListener("blur", cancel);
      },
    };
  });
  return [
    plugin,
    EditorView.mouseSelectionStyle.of((view, event) => {
      const owned = styles.get(event);
      return owned?.view === view ? owned.style : null;
    }),
  ];
}
