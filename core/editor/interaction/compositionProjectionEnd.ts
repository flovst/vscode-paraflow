import type { StateEffect } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";
import { checkpointOrdinaryCompositionHistory } from "./ordinaryCompositionHistory";

/** Release projection guards only after CM has read the final native DOM. */
export const compositionProjectionEnd = ViewPlugin.define(
  (view) => {
    let effects: StateEffect<unknown>[] = [];
    let generation = 0;
    let destroyed = false;

    function cancel() {
      effects = [];
      generation++;
    }
    function finish() {
      if (!effects.length || destroyed) return;
      const pending = effects;
      cancel();
      // CM has flushed native DOM before measurement and key observers. Restore
      // canceled body owners before guards normalize partially revealed prefixes.
      checkpointOrdinaryCompositionHistory(view, true);
      view.dispatch({ effects: pending });
    }
    return {
      cancel,
      finish,
      defer(effect: StateEffect<unknown>) {
        effects.push(effect);
        const current = generation;
        view.requestMeasure({
          key: this,
          read: () => undefined,
          write() {
            // Measurement flushes native mutations first. Its write phase still
            // forbids dispatch, so finish once that public lifecycle has ended.
            queueMicrotask(() => {
              if (!destroyed && current === generation) finish();
            });
          },
        });
      },
      update(update) {
        if (update.transactions.some((transaction) => transaction.reconfigured))
          cancel();
      },
      destroy() {
        destroyed = true;
        cancel();
      },
    };
  },
  {
    eventObservers: {
      compositionstart(_event, view) {
        view.plugin(compositionProjectionEnd)!.cancel();
      },
      keydown(event, view) {
        const key = event as KeyboardEvent;
        if (key.isComposing || key.keyCode === 229 || key.key === "Process")
          return;
        // CM forceFlush runs before key observers and the production keymap.
        view.plugin(compositionProjectionEnd)!.finish();
      },
    },
  },
);

export function deferCompositionProjectionEnd(
  view: EditorView,
  effect: StateEffect<unknown>,
): void {
  view.plugin(compositionProjectionEnd)!.defer(effect);
}
