import { StateEffect, StateField, type Extension } from "@codemirror/state";
import { ViewPlugin } from "@codemirror/view";

const setPointerHeld = StateEffect.define<boolean>();

export const inlineRevealPointerHeld = StateField.define<boolean>({
  create: () => false,
  update(value, transaction) {
    if (transaction.docChanged || transaction.reconfigured) return false;
    for (const effect of transaction.effects) {
      if (effect.is(setPointerHeld)) value = effect.value;
    }
    return value;
  },
});

let pointerExtension: Extension | undefined;
export function createInlineRevealPointerExtension(): Extension {
  return (pointerExtension ??= [
    inlineRevealPointerHeld,
    ViewPlugin.define(
      (view) => {
        const document = view.dom.ownerDocument!;
        const window = document.defaultView!;
        let alive = true;
        const release = (): void => {
          if (view.state.field(inlineRevealPointerHeld)) {
            view.dispatch({ effects: setPointerHeld.of(false) });
          }
        };
        const mouseup = (event: MouseEvent): void => {
          if (event.button !== 0) return;
          // CM must finish its release selection before the projection changes.
          queueMicrotask(() => {
            if (alive) release();
          });
        };
        document.addEventListener("mouseup", mouseup);
        document.addEventListener("pointercancel", release);
        window.addEventListener("blur", release);
        return {
          destroy() {
            alive = false;
            document.removeEventListener("mouseup", mouseup);
            document.removeEventListener("pointercancel", release);
            window.removeEventListener("blur", release);
          },
        };
      },
      {
        eventObservers: {
          mousedown(event, view) {
            if ((event as MouseEvent).button === 0) {
              view.dispatch({ effects: setPointerHeld.of(true) });
            }
          },
          keydown(_event, view) {
            if (view.state.field(inlineRevealPointerHeld)) {
              view.dispatch({ effects: setPointerHeld.of(false) });
            }
          },
          blur(_event, view) {
            if (view.state.field(inlineRevealPointerHeld)) {
              view.dispatch({ effects: setPointerHeld.of(false) });
            }
          },
        },
      },
    ),
  ]);
}
