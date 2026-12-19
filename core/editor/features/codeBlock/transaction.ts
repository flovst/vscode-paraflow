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
import type { CodeEditPlan } from "./editPlan";

export function dispatchCodePlan(
  view: EditorView,
  plan: CodeEditPlan,
  userEvent = "input",
  extraEffects: readonly StateEffect<unknown>[] = [],
  selection?: EditorSelection,
): boolean {
  if (view.state.readOnly) return false;
  const effects: StateEffect<unknown>[] = [...extraEffects];
  if (plan.outerParagraphAnchor !== null)
    effects.push(registerEmptyBody.of(plan.outerParagraphAnchor));
  if (plan.outerListBody !== null)
    effects.push(registerCreatedListBodies.of([plan.outerListBody]));
  if (plan.outerQuoteBody !== null)
    effects.push(registerCreatedQuoteBodies.of([plan.outerQuoteBody]));
  const before = view.state;
  view.dispatch({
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
  return !plan.changes.length || view.state.doc !== before.doc;
}
