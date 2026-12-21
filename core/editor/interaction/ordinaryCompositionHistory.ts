import { invertedEffects, undo, undoDepth } from "@codemirror/commands";
import { Transaction, type Extension } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";

const checkpoints = new WeakMap<
  EditorView,
  (domReadComplete?: boolean) => void
>();

export function checkpointOrdinaryCompositionHistory(
  view: EditorView,
  domReadComplete = false,
): void {
  checkpoints.get(view)?.(domReadComplete);
}

/** Remove only the net-zero history group owned by a canceled native input. */
export function createOrdinaryCompositionHistoryExtension(
  excluded: (view: EditorView) => boolean,
): Extension {
  return ViewPlugin.define(
    (view) => {
      const window = view.dom.ownerDocument!.defaultView!;
      let pending:
        | {
            state: typeof view.state;
            lineText: string;
            changed: boolean;
            ended: boolean;
          }
        | undefined;
      let timer: number | undefined;

      function clear() {
        pending = undefined;
        if (timer !== undefined) window.clearTimeout(timer);
        timer = undefined;
      }
      function lineAtCaret() {
        const point = view.domAtPos(view.state.selection.main.head);
        const element =
          point.node.nodeType === 1
            ? (point.node as Element)
            : point.node.parentElement;
        return element?.closest(".cm-line");
      }
      function checkpoint(domReadComplete = false) {
        const owner = pending;
        if (!owner?.ended || excluded(view)) return;
        const state = view.state;
        const lineText = lineAtCaret()?.textContent;
        if (
          !owner.changed ||
          state.readOnly ||
          !state.doc.eq(owner.state.doc) ||
          // Gecko's DOM read resets cursor association after cancellation.
          !state.selection.eq(owner.state.selection) ||
          undoDepth(state) !== undoDepth(owner.state) + 1 ||
          // Cancellation can reveal a source prefix whose presentation is
          // restored by the canceled group's own history effects.
          (!domReadComplete &&
            lineText !== owner.lineText &&
            lineText !== state.doc.lineAt(state.selection.main.head).text)
        )
          return;

        let cleanup: Transaction | undefined;
        undo({
          state,
          dispatch: (transaction) => {
            cleanup = transaction;
          },
        });
        if (
          view.state !== state ||
          !cleanup ||
          !cleanup.changes.empty ||
          !cleanup.newSelection.eq(owner.state.selection, true)
        )
          return;
        // Use the standard transaction so the group's own restoration effects
        // run exactly as they would during Undo, without touching other groups.
        clear();
        view.dispatch(cleanup);
      }
      function schedule(terminalInput: boolean) {
        if (timer !== undefined) window.clearTimeout(timer);
        // CM reads compositionend DOM in a microtask; Gecko may then emit its
        // final input. Neither delay is proof of convergence: compare the owned
        // line's actual DOM with its pre-composition text at the checkpoint.
        timer = window.setTimeout(
          () => {
            timer = undefined;
            checkpoint();
          },
          terminalInput ? 0 : 50,
        );
      }
      const start = (event: CompositionEvent) => {
        if (event.target !== view.contentDOM) return;
        clear();
        if (view.state.readOnly || excluded(view)) return;
        const line = lineAtCaret();
        if (!line) return;
        pending = {
          state: view.state,
          lineText: line.textContent!,
          changed: false,
          ended: false,
        };
      };
      const end = (event: CompositionEvent) => {
        if (event.target !== view.contentDOM) return;
        if (!pending) return;
        if (event.data !== "" || excluded(view)) {
          clear();
          return;
        }
        pending.ended = true;
        schedule(false);
      };
      const input = (event: Event) => {
        if (
          event.target === view.contentDOM &&
          pending?.ended &&
          !("isComposing" in event && event.isComposing)
        )
          schedule(true);
      };
      view.contentDOM.addEventListener("compositionstart", start, true);
      view.contentDOM.addEventListener("compositionend", end, true);
      view.contentDOM.addEventListener("input", input, true);
      checkpoints.set(view, checkpoint);
      return {
        checkpoint,
        update(update) {
          if (!pending) return;
          for (const transaction of update.transactions) {
            // A DOM read after compositionend can be labeled ordinary typing.
            const canceledTerminalInput =
              pending.ended &&
              transaction.isUserEvent("input.type") &&
              transaction.newDoc.eq(pending.state.doc);
            if (
              transaction.reconfigured ||
              transaction.state.readOnly ||
              excluded(view) ||
              (transaction.docChanged &&
                ((!transaction.isUserEvent("input.type.compose") &&
                  !canceledTerminalInput) ||
                  transaction.annotation(Transaction.addToHistory) ===
                    false)) ||
              (transaction.effects.length > 0 &&
                !transaction.docChanged &&
                transaction.startState
                  .facet(invertedEffects)
                  .some((invert) => invert(transaction).length > 0))
            ) {
              clear();
              return;
            }
            if (transaction.docChanged) pending.changed = true;
          }
        },
        destroy() {
          clear();
          checkpoints.delete(view);
          view.contentDOM.removeEventListener("compositionstart", start, true);
          view.contentDOM.removeEventListener("compositionend", end, true);
          view.contentDOM.removeEventListener("input", input, true);
        },
      };
    },
    {
      eventObservers: {
        keydown(event) {
          // CM flushes pending DOM input before observers and runs commands after.
          const key = event as KeyboardEvent;
          if (!key.isComposing && key.keyCode !== 229) this.checkpoint();
        },
      },
    },
  );
}
