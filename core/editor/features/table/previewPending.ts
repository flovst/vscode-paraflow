import type { EditorState } from "@codemirror/state";
import type { ViewUpdate } from "@codemirror/view";

export interface PreviewPendingHost {
  readonly summary: HTMLElement;
  changed(): void;
  status(message: string): void;
  focusWrapper(): void;
  onError(error: unknown): void;
}

/** Local DOM lifetime only; the owning family validates its own snapshot. */
export function createPreviewPending<Snapshot>(
  toolbar: HTMLDetailsElement,
  preview: HTMLElement,
  host: PreviewPendingHost,
  labels: { apply: string; cancel: string; cancelled: string },
  valid: (state: EditorState, snapshot: Snapshot) => boolean,
  currentState: () => EditorState,
) {
  const document = toolbar.ownerDocument!;
  let pending: Snapshot | null = null,
    destroyed = false;
  function guard(action: () => void) {
    try {
      action();
    } catch (error) {
      host.onError(error);
    }
  }
  function clear(focus = false) {
    pending = null;
    if (focus) host.focusWrapper();
    else if (toolbar.open && preview.contains(document.activeElement))
      host.summary.focus({ preventScroll: true });
    preview.replaceChildren();
  }
  function cancel(focus = false) {
    if (!pending) return false;
    clear(focus);
    host.status(labels.cancelled);
    return true;
  }
  return {
    get pending() {
      return pending !== null;
    },
    show(snapshot: Snapshot, display: HTMLElement, onApply: () => void) {
      const apply = document.createElement("button"),
        cancelButton = document.createElement("button");
      apply.type = cancelButton.type = "button";
      apply.textContent = labels.apply;
      cancelButton.textContent = labels.cancel;
      apply.addEventListener("click", () =>
        guard(() => {
          if (
            destroyed ||
            !apply.isConnected ||
            !toolbar.isConnected ||
            !toolbar.open ||
            pending !== snapshot
          )
            return;
          if (!valid(currentState(), snapshot)) {
            cancel();
            host.changed();
            return;
          }
          clear();
          host.changed();
          onApply();
        }),
      );
      cancelButton.addEventListener("click", () =>
        guard(() => {
          if (
            destroyed ||
            !cancelButton.isConnected ||
            !toolbar.isConnected ||
            pending !== snapshot
          )
            return;
          cancel(true);
          host.changed();
        }),
      );
      pending = snapshot;
      preview.append(display, apply, cancelButton);
      host.status("");
      host.changed();
      apply.focus();
    },
    cancel,
    update(update: ViewUpdate) {
      if (destroyed || !pending) return;
      const snapshot = pending;
      if (
        update.transactions.some((tr) => !valid(tr.state, snapshot)) ||
        !valid(update.state, snapshot)
      )
        cancel();
    },
    destroy() {
      destroyed = true;
      pending = null;
      preview.replaceChildren();
    },
  };
}
