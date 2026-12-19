import { isolateHistory } from "@codemirror/commands";
import {
  Annotation,
  ChangeSet,
  EditorSelection,
  EditorState,
  Facet,
  Prec,
  StateEffect,
  StateField,
  Text,
  Transaction,
  type Extension,
} from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";
import { codeSelectionContext } from "./index";
import { codeVirtualBodyAt, registerCodeVirtualBody } from "./state";

interface PendingBody {
  readonly anchor: number;
  readonly bodyFrom: number;
  readonly to: number;
  readonly selection: EditorSelection;
  readonly denied: boolean;
}

const begin = StateEffect.define<PendingBody>();
const clear = StateEffect.define<null>();
const accounting = Annotation.define<boolean>();
const deferEnd =
  Facet.define<(view: EditorView, effect: StateEffect<unknown>) => boolean>();

/** Keep bridge resets out of view.update until the owned native DOM is read. */
export function deferCodeCompositionEnd(
  view: EditorView,
  effect: StateEffect<unknown>,
): boolean {
  return view.state.facet(deferEnd).some((defer) => defer(view, effect));
}

/** Basis of a prepared sequential transaction relative to the live session. */
export const codeCompositionPrefix = Annotation.define<ChangeSet>();
/** The complete batch leaves the current source bytes unchanged. */
export const codeCompositionAccounting = Annotation.define<{
  readonly basis: EditorState;
  readonly changes: ChangeSet;
}>();

const pendingBody = StateField.define<PendingBody | null>({
  create: () => null,
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(clear)) return null;
      if (effect.is(begin)) return effect.value;
    }
    if (!value || !transaction.docChanged) return value;
    return {
      ...value,
      to: transaction.changes.mapPos(value.to, 1),
    };
  },
});

function owned(transaction: Transaction, pending: PendingBody): boolean {
  let result = !pending.denied;
  transaction.changes.iterChangedRanges((from, to) => {
    if (from < pending.bodyFrom || to > pending.to) result = false;
  });
  return result;
}

export function createCodeCompositionExtension(
  onError: (error: unknown) => void,
  onSettled: () => void = () => {},
) {
  // Each extension instance belongs to one mounted root editor.
  let overlap = false;
  const lifecycle = ViewPlugin.define((view) => {
    const document = view.dom.ownerDocument!;
    const window = document.defaultView!;
    let ended = false;
    let terminalInput = false;
    let ready = false;
    let timer: number | undefined;
    let destroyed = false;
    let endEffects: StateEffect<unknown>[] = [];
    let failure: Error | undefined;
    const waiters = new Set<{ resolve(): void; reject(error: Error): void }>();

    function settled() {
      failure = undefined;
      onSettled();
      for (const waiter of waiters) waiter.resolve();
      waiters.clear();
    }

    function report(message: string): false {
      const error = new Error(message);
      failure = error;
      for (const waiter of waiters) waiter.reject(error);
      waiters.clear();
      onError(error);
      return false;
    }

    function converged(pending: PendingBody): boolean {
      if (pending.denied) return true;
      const start = view.domAtPos(pending.bodyFrom);
      const end = view.domAtPos(pending.to);
      const range = document.createRange();
      range.setStart(start.node, start.offset);
      range.setEnd(end.node, end.offset);
      return (
        range.toString() ===
        view.state.doc.sliceString(pending.bodyFrom, pending.to)
      );
    }

    function settle(): boolean {
      const pending = view.state.field(pendingBody);
      if (!pending) return true;
      if (overlap || !ended || !ready || !converged(pending)) return false;
      const state = view.state;
      if (pending.denied) {
        view.dispatch({ effects: [clear.of(null), ...endEffects] });
        endEffects = [];
        settled();
        return true;
      }
      const text = state.doc.slice(pending.anchor, pending.to);
      const removal = state.changes({ from: pending.anchor, to: pending.to });
      const complete = removal.compose(
        ChangeSet.of({ from: pending.anchor, insert: text }, removal.newLength),
      );
      const identity =
        pending.to === pending.bodyFrom
          ? []
          : [codeCompositionAccounting.of({ basis: state, changes: complete })];
      const rollback = state.update({
        changes: { from: pending.anchor, to: pending.to },
        selection: pending.selection,
        effects: [
          clear.of(null),
          registerCodeVirtualBody.of(pending.anchor),
          ...(pending.to === pending.bodyFrom ? endEffects : []),
        ],
        annotations: [
          accounting.of(true),
          Transaction.addToHistory.of(false),
          ...identity,
        ],
      });
      if (
        !rollback.newDoc.eq(removal.apply(state.doc)) ||
        !rollback.newSelection.eq(pending.selection, true) ||
        !codeVirtualBodyAt(rollback.state, pending.anchor) ||
        rollback.state.field(pendingBody) !== null ||
        rollback.annotation(Transaction.addToHistory) !== false ||
        (pending.to === pending.bodyFrom &&
          !endEffects.every((effect) => rollback.effects.includes(effect)))
      )
        return report("CODE_COMPOSITION_ROLLBACK_REJECTED");
      if (pending.to === pending.bodyFrom) {
        view.dispatch(rollback);
        endEffects = [];
        settled();
        return true;
      }
      const commit = rollback.state.update({
        changes: { from: pending.anchor, insert: text },
        selection: state.selection,
        effects: endEffects,
        annotations: [
          accounting.of(true),
          codeCompositionPrefix.of(rollback.changes),
          ...identity,
          Transaction.userEvent.of("input.code-composition"),
          isolateHistory.of("full"),
        ],
      });
      if (
        !commit.newDoc.eq(state.doc) ||
        !commit.newSelection.eq(state.selection, true) ||
        commit.annotation(Transaction.addToHistory) === false ||
        commit.annotation(isolateHistory) !== "full" ||
        commit.annotation(Transaction.userEvent) !== "input.code-composition" ||
        !endEffects.every((effect) => commit.effects.includes(effect))
      )
        return report("CODE_COMPOSITION_COMMIT_REJECTED");
      view.dispatch([rollback, commit]);
      endEffects = [];
      settled();
      return true;
    }

    function checkpoint() {
      timer = undefined;
      if (destroyed || !ended || !view.state.field(pendingBody)) return;
      if (!converged(view.state.field(pendingBody)!)) {
        return;
      }
      ready = true;
      settle();
    }
    function schedule() {
      if (timer !== undefined) window.clearTimeout(timer);
      // Observed Gecko emits final input after compositionend (about 11ms).
      // Without that event, use CM's own 50ms composition cleanup interval.
      // Both paths still require source/DOM convergence before any dispatch.
      timer = window.setTimeout(checkpoint, terminalInput ? 0 : 50);
    }
    function belongs(event: Event) {
      return (
        event.target instanceof window.Node &&
        view.contentDOM.contains(event.target as Node)
      );
    }
    const start = (event: Event) => {
      const pending = view.state.field(pendingBody);
      if (!belongs(event) || !pending) return;
      if (timer !== undefined) window.clearTimeout(timer);
      timer = undefined;
      ready = false;
      // This capture boundary precedes every B bridge start effect and input.
      if (!overlap && ended && converged(pending)) {
        ready = true;
        if (settle()) {
          ended = false;
          terminalInput = false;
          ready = false;
          return;
        }
      }
      // Unread A DOM and B cannot be split through public CM APIs. Keep only
      // accepted source; this explicitly failed lifetime cannot auto-settle.
      const firstOverlap = !overlap;
      overlap = true;
      ended = false;
      ready = false;
      event.stopImmediatePropagation();
      if (firstOverlap) report("CODE_COMPOSITION_OVERLAP");
    };
    const end = (event: Event) => {
      if (overlap || !belongs(event) || !view.state.field(pendingBody)) return;
      ended = true;
      ready = false;
      schedule();
    };
    const input = (event: Event) => {
      if (
        belongs(event) &&
        !overlap &&
        ended &&
        view.state.field(pendingBody) &&
        !(event as InputEvent).isComposing
      ) {
        terminalInput = true;
        ready = false;
        schedule();
      }
    };
    const keydown = (event: KeyboardEvent) => {
      if (!belongs(event) || !view.state.field(pendingBody)) return;
      if (event.key === "Enter" && event.isComposing) return;
      if (
        !event.ctrlKey &&
        !event.metaKey &&
        ![
          "Enter",
          "Backspace",
          "Delete",
          "Tab",
          "Home",
          "End",
          "ArrowLeft",
          "ArrowRight",
          "ArrowUp",
          "ArrowDown",
        ].includes(event.key)
      )
        return;
      if (ended && settle()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    document.addEventListener("compositionstart", start, true);
    document.addEventListener("compositionend", end, true);
    document.addEventListener("input", input, true);
    document.addEventListener("keydown", keydown, true);
    return {
      settle,
      whenSettled(): Promise<void> {
        if (failure) return Promise.reject(failure);
        if (!view.state.field(pendingBody)) return Promise.resolve();
        return new Promise((resolve, reject) =>
          waiters.add({ resolve, reject }),
        );
      },
      deferEnd(effect: StateEffect<unknown>) {
        if ((!ended && !overlap) || !view.state.field(pendingBody))
          return false;
        endEffects.push(effect);
        return true;
      },
      start() {
        const state = view.state;
        const anchor = state.selection.main.head;
        if (state.readOnly || !codeVirtualBodyAt(state, anchor)) return false;
        const context = codeSelectionContext(view);
        if (!context || context.model.blocks[context.block].rows.length)
          return false;
        const prefix =
          "\n" +
          context.model.continuationPrefix(
            context.block,
            state.doc.lineAt(anchor).number,
          );
        const pending: PendingBody = {
          anchor,
          bodyFrom: anchor + prefix.length,
          to: anchor + prefix.length,
          selection: state.selection,
          denied: false,
        };
        ended = false;
        terminalInput = false;
        ready = false;
        const changes = state.changes({
          from: anchor,
          insert: Text.of(prefix.split("\n")),
        });
        const selection = EditorSelection.single(pending.bodyFrom);
        const transaction = state.update({
          changes,
          selection,
          effects: begin.of(pending),
          annotations: Transaction.addToHistory.of(false),
        });
        const accepted =
          transaction.newDoc.eq(changes.apply(state.doc)) &&
          transaction.newSelection.eq(selection, true) &&
          transaction.state.field(pendingBody) === pending;
        if (
          accepted &&
          transaction.annotation(Transaction.addToHistory) === false
        ) {
          view.dispatch(transaction);
        } else {
          view.dispatch({
            effects: begin.of({
              ...pending,
              bodyFrom: anchor,
              to: anchor,
              denied: true,
            }),
          });
          if (accepted) report("CODE_COMPOSITION_MATERIALIZATION_REJECTED");
        }
        return false;
      },
      destroy() {
        destroyed = true;
        if (waiters.size) {
          const error = new Error("CODE_COMPOSITION_DESTROYED");
          for (const waiter of waiters) waiter.reject(error);
          waiters.clear();
        }
        if (timer !== undefined) window.clearTimeout(timer);
        document.removeEventListener("compositionstart", start, true);
        document.removeEventListener("compositionend", end, true);
        document.removeEventListener("input", input, true);
        document.removeEventListener("keydown", keydown, true);
      },
    };
  });
  const extension: Extension = [
    pendingBody,
    lifecycle,
    deferEnd.of((view, effect) => view.plugin(lifecycle)!.deferEnd(effect)),
    Prec.highest(
      EditorView.domEventHandlers({
        compositionstart(_event, view) {
          return view.plugin(lifecycle)!.start();
        },
      }),
    ),
    EditorState.transactionFilter.of((transaction) => {
      const pending = transaction.startState.field(pendingBody);
      if (
        !pending ||
        !transaction.docChanged ||
        transaction.annotation(accounting)
      )
        return transaction;
      if (overlap || !owned(transaction, pending)) return [];
      return [{ annotations: Transaction.addToHistory.of(false) }, transaction];
    }),
  ];
  // The lifecycle remains mounted while the mode compartment is reconfigured.
  return {
    extension,
    pending: (view: EditorView) => view.state.field(pendingBody) !== null,
    settle: (view: EditorView) =>
      !view.state.field(pendingBody) || view.plugin(lifecycle)!.settle(),
    whenSettled: (view: EditorView): Promise<void> =>
      !view.state.field(pendingBody)
        ? Promise.resolve()
        : view.plugin(lifecycle)!.whenSettled(),
  };
}
