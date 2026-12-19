import { isolateHistory } from "@codemirror/commands";
import {
  EditorSelection,
  Text,
  Transaction,
  type ChangeSet,
} from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import {
  footnoteDefinitionTarget,
  footnoteReferenceTarget,
  type FootnoteSourceIndex,
} from "../../../markdown/footnoteSource";
import { footnoteContext } from "./context";
import { planFootnoteBodyReplace } from "./editPlan";

function currentIndex(
  view: EditorView,
  index: FootnoteSourceIndex,
): FootnoteSourceIndex | null {
  if (view.composing || view.compositionStarted) return null;
  const current = footnoteContext(view.state);
  return current &&
    current.source === index.source &&
    current.tree === index.tree
    ? current
    : null;
}

function exactReplacement(
  changes: ChangeSet,
  from: number,
  to: number,
  insert: Text,
): boolean {
  let count = 0;
  let exact = true;
  changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    count++;
    if (fromA !== from || toA !== to || !inserted.eq(insert)) exact = false;
  }, true);
  return count === 1 && exact;
}

export function replaceFootnoteBody(
  view: EditorView,
  index: FootnoteSourceIndex,
  definition: number,
  insert: string,
  userEvent: "input" | "input.type" = "input",
): boolean {
  const current = currentIndex(view, index);
  const state = view.state;
  if (!current || state.readOnly || state.selection.ranges.length !== 1)
    return false;
  const plan = planFootnoteBodyReplace(
    current,
    definition,
    state.selection.main,
    insert,
  );
  if (!plan) return false;
  const inserted = Text.of([plan.change.insert]);
  const selection = EditorSelection.single(plan.selection.anchor);
  const isolation = userEvent === "input.type" ? undefined : "full";
  const transaction = state.update({
    changes: { ...plan.change, insert: inserted },
    selection,
    annotations: [
      Transaction.userEvent.of(userEvent),
      ...(isolation ? [isolateHistory.of(isolation)] : []),
    ],
  });
  if (
    !exactReplacement(
      transaction.changes,
      plan.change.from,
      plan.change.to,
      inserted,
    ) ||
    !transaction.newSelection.eq(selection, true) ||
    transaction.annotation(Transaction.userEvent) !== userEvent ||
    transaction.annotation(Transaction.addToHistory) === false ||
    transaction.annotation(isolateHistory) !== isolation
  )
    return false;
  view.dispatch(transaction);
  return (
    view.state.doc.eq(transaction.newDoc) &&
    view.state.selection.eq(selection, true)
  );
}

function navigate(view: EditorView, position: number): boolean {
  const state = view.state;
  const selection = EditorSelection.single(position);
  if (state.selection.eq(selection, true)) return false;
  const transaction = state.update({
    selection,
    annotations: Transaction.addToHistory.of(false),
    scrollIntoView: true,
  });
  if (
    !transaction.changes.empty ||
    transaction.newDoc !== state.doc ||
    !transaction.newSelection.eq(selection, true) ||
    transaction.annotation(Transaction.addToHistory) !== false ||
    transaction.annotation(isolateHistory) !== undefined ||
    !transaction.scrollIntoView
  )
    return false;
  view.dispatch(transaction);
  return (
    view.state.doc === state.doc && view.state.selection.eq(selection, true)
  );
}

export function goToFootnoteDefinition(
  view: EditorView,
  index: FootnoteSourceIndex,
  reference: number,
): boolean {
  const current = currentIndex(view, index);
  const target = current && footnoteDefinitionTarget(current, reference);
  return target ? navigate(view, target.from) : false;
}

export function goToFootnoteReference(
  view: EditorView,
  index: FootnoteSourceIndex,
  definition: number,
  occurrence: number,
): boolean {
  const current = currentIndex(view, index);
  const target =
    current && footnoteReferenceTarget(current, definition, occurrence);
  return target ? navigate(view, target.from) : false;
}
