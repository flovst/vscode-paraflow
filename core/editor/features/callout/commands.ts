import { isolateHistory } from "@codemirror/commands";
import { Text, Transaction, type ChangeSet } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { calloutContext } from "./context";
import {
  planCalloutRemove,
  planCalloutTypeChange,
  validateCalloutType,
  type CalloutEditPlan,
} from "./editPlan";
import type { CalloutSourceIndex } from "./sourceModel";

function currentIndex(
  view: EditorView,
  index: CalloutSourceIndex,
): CalloutSourceIndex | null {
  if (
    view.state.readOnly ||
    view.composing ||
    view.compositionStarted ||
    view.state.selection.ranges.length !== 1
  )
    return null;
  const current = calloutContext(view.state);
  return current &&
    current.source === index.source &&
    current.tree === index.tree
    ? current
    : null;
}

function exactChange(
  changes: ChangeSet,
  plan: CalloutEditPlan,
  insert: Text,
): boolean {
  let count = 0;
  let exact = true;
  changes.iterChanges((from, to, _fromB, _toB, inserted) => {
    count++;
    if (
      from !== plan.change.from ||
      to !== plan.change.to ||
      !inserted.eq(insert)
    )
      exact = false;
  }, true);
  return count === 1 && exact;
}

function applyCalloutPlan(
  view: EditorView,
  plan: CalloutEditPlan,
  userEvent: "input.callout-type" | "input.callout-remove",
): boolean {
  const state = view.state;
  const insert = Text.of([plan.change.insert]);
  const changes = state.changes({ ...plan.change, insert });
  const selection = state.selection.map(changes);
  const intendedDoc = changes.apply(state.doc);
  const transaction = state.update({
    changes,
    selection,
    annotations: [
      Transaction.userEvent.of(userEvent),
      isolateHistory.of("full"),
    ],
  });
  if (
    !exactChange(transaction.changes, plan, insert) ||
    !transaction.newSelection.eq(selection, true) ||
    transaction.annotation(Transaction.userEvent) !== userEvent ||
    transaction.annotation(isolateHistory) !== "full" ||
    transaction.annotation(Transaction.addToHistory) === false
  )
    return false;
  view.dispatch(transaction);
  return (
    view.state.doc.eq(intendedDoc) && view.state.selection.eq(selection, true)
  );
}

export function changeCalloutType(
  view: EditorView,
  index: CalloutSourceIndex,
  callout: number,
  type: string,
): boolean {
  validateCalloutType(type);
  const current = currentIndex(view, index);
  const plan = current && planCalloutTypeChange(current, callout, type);
  return plan ? applyCalloutPlan(view, plan, "input.callout-type") : false;
}

export function removeCallout(
  view: EditorView,
  index: CalloutSourceIndex,
  callout: number,
): boolean {
  const current = currentIndex(view, index);
  const plan = current && planCalloutRemove(current, callout);
  return plan ? applyCalloutPlan(view, plan, "input.callout-remove") : false;
}
