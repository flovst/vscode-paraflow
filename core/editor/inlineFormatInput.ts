import { isolateHistory } from "@codemirror/commands";
import {
  Annotation,
  EditorSelection,
  EditorState,
  Prec,
  StateEffect,
  StateField,
  Transaction,
  type Extension,
} from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";
import {
  canEditInlineMarkdown,
  canFormatAfterInput,
  planEditorFormatCommand,
} from "./formatCommands";
import { EDITOR_INPUT_HANDOFF_EVENT } from "./inputHandoff";

export type InlineFormatInputMark =
  | "bold"
  | "italic"
  | "strikethrough"
  | "highlight"
  | "inline-code";

export interface PendingInlineFormat {
  readonly mark: InlineFormatInputMark;
  readonly from: number;
  readonly to: number;
  readonly composing: boolean;
}

const arm = StateEffect.define<PendingInlineFormat>();
const beginComposition = StateEffect.define<null>();
export const cancelInlineFormatInput = StateEffect.define<null>();
const committed = Annotation.define<boolean>();
const checkpoints = new WeakMap<EditorView, () => void>();

/** Complete optional formatting after the native input handoff has settled. */
export function checkpointInlineFormatInput(view: EditorView): void {
  checkpoints.get(view)?.();
}

const pending = StateField.define<PendingInlineFormat | null>({
  create: () => null,
  update(value, transaction) {
    if (
      transaction.reconfigured ||
      transaction.state.readOnly ||
      transaction.isUserEvent("undo") ||
      transaction.isUserEvent("redo")
    )
      return null;
    for (const effect of transaction.effects) {
      if (effect.is(cancelInlineFormatInput)) return null;
      if (effect.is(arm)) return effect.value;
      if (effect.is(beginComposition) && value)
        value = { ...value, composing: true };
    }
    if (!value) return null;
    if (transaction.docChanged) {
      if (!value.composing || !transaction.isUserEvent("input.type.compose"))
        return null;
      let owned = true;
      transaction.changes.iterChangedRanges((from, to) => {
        if (from < value!.from || to > value!.to) owned = false;
      });
      if (!owned) return null;
      value = {
        ...value,
        from: transaction.changes.mapPos(value.from, -1),
        to: transaction.changes.mapPos(value.to, 1),
      };
      if (transaction.newDoc.sliceString(value.from, value.to).includes("\n"))
        return null;
    }
    const { ranges, main } = transaction.newSelection;
    if (
      ranges.length !== 1 ||
      main.from < value.from ||
      main.to > value.to ||
      (!value.composing && !main.empty)
    )
      return null;
    return value;
  },
});

export function pendingInlineFormat(
  state: EditorState,
): PendingInlineFormat | null {
  return state.field(pending);
}

/** Arm only contexts accepted by the existing inline source planner. */
export function armInlineFormatInput(
  view: EditorView,
  mark: InlineFormatInputMark,
): boolean {
  const { state } = view;
  const selection = state.selection.main;
  if (
    state.readOnly ||
    view.composing ||
    view.compositionStarted ||
    state.selection.ranges.length !== 1 ||
    !selection.empty ||
    !canEditInlineMarkdown(state)
  )
    return false;
  const current = state.field(pending);
  if (current?.mark === mark) {
    view.dispatch({ effects: cancelInlineFormatInput.of(null) });
    return true;
  }
  // An existing mark has its own immediate toggle action.
  if (planEditorFormatCommand(state, mark)) return false;
  if (!canFormatAfterInput(state, mark)) return false;
  view.dispatch({
    effects: arm.of({
      mark,
      from: selection.head,
      to: selection.head,
      composing: false,
    }),
    annotations: Transaction.addToHistory.of(false),
  });
  return true;
}

function wrapInput(transaction: Transaction) {
  const value = transaction.startState.field(pending);
  if (
    !value ||
    value.composing ||
    !transaction.docChanged ||
    transaction.annotation(Transaction.userEvent) !== "input.type"
  )
    return transaction;
  let insertion: { from: number; to: number; text: string } | undefined;
  let count = 0;
  transaction.changes.iterChanges((from, to, fromB, toB, text) => {
    count++;
    if (from === value.from && to === value.to)
      insertion = { from: fromB, to: toB, text: text.toString() };
  });
  if (
    count !== 1 ||
    !insertion ||
    !insertion.text ||
    insertion.text.includes("\n") ||
    transaction.newSelection.ranges.length !== 1 ||
    !transaction.newSelection.main.empty ||
    transaction.newSelection.main.head !== insertion.to
  )
    return transaction;
  const selected = transaction.state.update({
    selection: EditorSelection.range(insertion.from, insertion.to),
    filter: false,
  }).state;
  const plan = planEditorFormatCommand(selected, value.mark);
  if (!plan) return transaction;
  const selection = selected.update({ ...plan, filter: false }).newSelection;
  // Sequential specs are merged into one transaction before capacity checks.
  return [
    transaction,
    {
      changes: plan.changes,
      selection: EditorSelection.cursor(selection.main.to),
      effects: cancelInlineFormatInput.of(null),
      annotations: [committed.of(true), isolateHistory.of("before")],
      sequential: true,
    },
  ];
}

/** No source bytes exist until a valid first input can own a complete mark. */
export function createInlineFormatInputExtension(
  onError: (error: unknown) => void,
): Extension {
  const lifecycle = ViewPlugin.define(
    (view) => {
      const document = view.dom.ownerDocument!;
      const window = document.defaultView!;
      let composition:
        | {
            text: string;
            offset: number;
            ended: boolean;
            handoff: boolean;
          }
        | undefined;
      let timer: number | undefined;
      let destroyed = false;

      function clear() {
        composition = undefined;
        if (timer !== undefined) window.clearTimeout(timer);
        timer = undefined;
      }
      function cancel() {
        clear();
        if (view.state.field(pending))
          view.dispatch({ effects: cancelInlineFormatInput.of(null) });
      }
      function schedule(delay: number) {
        if (timer !== undefined) window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          timer = undefined;
          checkpoint();
        }, delay);
      }
      function checkpoint() {
        const value = view.state.field(pending);
        if (!value?.composing || !composition?.ended) return;
        if (view.composing || view.compositionStarted) {
          schedule(50);
          return;
        }
        const text = view.state.sliceDoc(value.from, value.to);
        const start = view.domAtPos(value.from);
        const end = view.domAtPos(value.to);
        const range = document.createRange();
        range.setStart(start.node, start.offset);
        range.setEnd(end.node, end.offset);
        const expected =
          composition.text.slice(0, composition.offset) +
          text +
          composition.text.slice(composition.offset);
        const element =
          start.node.nodeType === 1
            ? (start.node as Element)
            : start.node.parentElement;
        // A timer alone cannot prove Gecko has read the final native candidate.
        if (
          range.toString() !== text ||
          element?.closest(".cm-line")?.textContent !== expected
        )
          return;
        if (!text || text.includes("\n")) {
          cancel();
          return;
        }
        const selected = view.state.update({
          selection: EditorSelection.range(value.from, value.to),
          filter: false,
        }).state;
        const plan = planEditorFormatCommand(selected, value.mark);
        if (!plan) {
          cancel();
          return;
        }
        const selection = selected.update({
          ...plan,
          filter: false,
        }).newSelection;
        clear();
        view.dispatch({
          changes: plan.changes,
          selection: EditorSelection.cursor(selection.main.to),
          effects: cancelInlineFormatInput.of(null),
          annotations: [
            committed.of(true),
            Transaction.userEvent.of("input.type.compose"),
            isolateHistory.of("after"),
          ],
        });
        if (view.state.field(pending)) cancel();
      }
      const start = (event: CompositionEvent) => {
        if (event.target !== view.contentDOM) return;
        if (composition) {
          checkpoint();
          if (composition) cancel();
        }
        const value = view.state.field(pending);
        if (!value || value.composing) return;
        const point = view.domAtPos(value.from);
        const element =
          point.node.nodeType === 1
            ? (point.node as Element)
            : point.node.parentElement;
        const line = element?.closest(".cm-line");
        if (!line) {
          cancel();
          return;
        }
        const before = document.createRange();
        before.selectNodeContents(line);
        before.setEnd(point.node, point.offset);
        composition = {
          text: line.textContent!,
          offset: before.toString().length,
          ended: false,
          handoff: false,
        };
        view.dispatch({
          effects: beginComposition.of(null),
          annotations: isolateHistory.of("before"),
        });
      };
      const end = (event: CompositionEvent) => {
        if (event.target !== view.contentDOM || !composition) return;
        composition.ended = true;
        schedule(50);
      };
      const input = (event: Event) => {
        if (
          event.target === view.contentDOM &&
          composition?.ended &&
          !("isComposing" in event && event.isComposing)
        )
          schedule(0);
      };
      const handoff = () => {
        if (composition) composition.handoff = true;
      };
      const blur = () => {
        if (!composition?.handoff) cancel();
      };
      view.contentDOM.addEventListener("compositionstart", start, true);
      view.contentDOM.addEventListener("compositionend", end, true);
      view.contentDOM.addEventListener("input", input, true);
      view.contentDOM.addEventListener("blur", blur, true);
      view.contentDOM.addEventListener(
        EDITOR_INPUT_HANDOFF_EVENT,
        handoff,
        true,
      );
      checkpoints.set(view, checkpoint);
      return {
        checkpoint,
        cancel,
        update(update) {
          if (!view.state.field(pending)) clear();
          if (
            update.transactions.some((transaction) =>
              transaction.annotation(committed),
            )
          ) {
            const state = view.state;
            // CM history otherwise derives Redo's caret from the pre-input map.
            Promise.resolve().then(() => {
              if (
                destroyed ||
                !view.state.doc.eq(state.doc) ||
                !view.state.selection.eq(state.selection)
              )
                return;
              try {
                view.dispatch({ selection: state.selection });
              } catch (error) {
                onError(error);
              }
            });
          }
        },
        destroy() {
          destroyed = true;
          clear();
          checkpoints.delete(view);
          view.contentDOM.removeEventListener("compositionstart", start, true);
          view.contentDOM.removeEventListener("compositionend", end, true);
          view.contentDOM.removeEventListener("input", input, true);
          view.contentDOM.removeEventListener("blur", blur, true);
          view.contentDOM.removeEventListener(
            EDITOR_INPUT_HANDOFF_EVENT,
            handoff,
            true,
          );
        },
      };
    },
    {
      eventObservers: {
        keydown(event) {
          const key = event as KeyboardEvent;
          if (key.isComposing || key.keyCode === 229) return;
          this.checkpoint();
          if (
            /^(?:Arrow|Home$|End$|Page|Escape$|Backspace$|Delete$|Enter$|Tab$)/.test(
              key.key,
            ) ||
            ((key.ctrlKey || key.metaKey) && /^[zy]$/i.test(key.key))
          )
            this.cancel();
        },
      },
    },
  );
  return [
    pending,
    Prec.lowest(EditorState.transactionFilter.of(wrapInput)),
    lifecycle,
  ];
}
