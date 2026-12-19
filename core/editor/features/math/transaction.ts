import { isolateHistory } from "@codemirror/commands";
import {
  Text,
  Transaction,
  type EditorSelection,
  type StateEffect,
} from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { registerEmptyBody } from "../paragraph";
import { registerCreatedListBodies } from "../structuredList/state";
import { registerCreatedQuoteBodies } from "../quote/state";
import type { MathEditPlan } from "./editPlan";
export function dispatchMathPlan(
  view: EditorView,
  plan: MathEditPlan,
  userEvent = "input",
  extraEffects: readonly StateEffect<unknown>[] = [],
  selection?: EditorSelection,
  preserveRedoSelection = false,
): boolean {
  if (view.state.readOnly) return false;
  const effects = [...extraEffects];
  if (plan.outerParagraphAnchor !== null)
    effects.push(registerEmptyBody.of(plan.outerParagraphAnchor));
  if (plan.outerListBody !== null)
    effects.push(registerCreatedListBodies.of([plan.outerListBody]));
  if (plan.outerQuoteBody !== null)
    effects.push(registerCreatedQuoteBodies.of([plan.outerQuoteBody]));
  const before = view.state;
  const transaction = before.update({
    changes: plan.changes.map((change) => ({
      ...change,
      insert: Text.of(change.insert.split("\n")),
    })),
    selection: selection ?? plan.selection,
    effects,
    annotations: [
      Transaction.userEvent.of(userEvent),
      ...(userEvent === "input.type" ? [] : [isolateHistory.of("full")]),
    ],
    scrollIntoView: true,
  });
  // History otherwise derives Redo's caret by mapping the pre-edit selection,
  // which places structural insertions after their closing delimiter.
  if (preserveRedoSelection && transaction.docChanged)
    view.dispatch([
      transaction,
      transaction.state.update({ selection: transaction.newSelection }),
    ]);
  else view.dispatch(transaction);
  return !plan.changes.length || view.state.doc !== before.doc;
}
