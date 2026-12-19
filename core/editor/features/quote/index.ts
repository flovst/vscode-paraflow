import { isolateHistory } from "@codemirror/commands";
import {
  Prec,
  Text,
  Transaction,
  type Extension,
  type StateEffect,
} from "@codemirror/state";
import { keymap, type EditorView } from "@codemirror/view";
import { ordinaryInlineBodyAllowsCaret, registerEmptyBody } from "../paragraph";
import { bodyTabInsertion } from "../paragraph/tab";
import { listContext } from "../structuredList/context";
import { registerCreatedListBodies } from "../structuredList/state";
import { planQuoteDelete, planQuoteReplace } from "./bodyEdit";
import { quoteBodyRowAt, quoteContext, type QuoteContext } from "./context";
import {
  createQuoteDraftLiveExtension,
  quoteComposing,
  quoteDraftAt,
} from "./draft";
import {
  finishQuotePlan,
  type QuoteEditPlan,
  type QuoteSelection,
} from "./editPlan";
import { planQuoteEmptyBackspace, planQuoteEnter } from "./enter";
import { createQuoteInputExtension } from "./input";
import { createQuoteNavigationExtension } from "./navigation";
import { createQuotePresentationExtension } from "./presentation";
import {
  consumeCreatedQuoteBody,
  createQuoteCommonExtension as createQuoteStateExtension,
  quoteCreatedBodies,
  registerCreatedQuoteBodies,
} from "./state";

function canEdit(view: EditorView): boolean {
  return (
    !view.state.readOnly &&
    !view.composing &&
    !view.compositionStarted &&
    !quoteComposing(view.state) &&
    view.state.selection.ranges.length === 1
  );
}

function allowsParagraphCaret(
  view: EditorView,
  context: QuoteContext,
  position: number,
  from: number,
  to: number,
): boolean {
  let paragraph = null;
  for (const side of [-1, 1] as const) {
    if ((side < 0 && position === from) || (side > 0 && position === to))
      continue;
    let node = context.tree.resolveInner(position, side);
    while (node.parent && node.type.isAnonymous) node = node.parent;
    if (node.name !== "Paragraph") return false;
    paragraph = node;
  }
  return (
    paragraph !== null &&
    ordinaryInlineBodyAllowsCaret(view.state, context.tree, paragraph, position)
  );
}

function allowsCaret(
  view: EditorView,
  context: QuoteContext,
  position: number,
): boolean {
  const row = quoteBodyRowAt(context, position);
  if (!row) return false;
  if (row.bodyFrom === row.line.to) return true;
  // Proven quote whitespace rows have no Paragraph node; their extra bytes are body content.
  if (/^[ \t]+$/.test(view.state.doc.sliceString(row.bodyFrom, row.line.to)))
    return true;
  const draft = quoteDraftAt(view.state);
  // The parser has already created a QuoteMark for this still-visible literal.
  if (
    draft?.owner?.kind === "quote" &&
    draft.owner.from === context.model.quotes[row.quote].syntax.from &&
    draft.markerFrom === row.bodyFrom &&
    position <= draft.markerFrom + 1 &&
    row.line.to === draft.markerFrom + 1
  )
    return true;
  return allowsParagraphCaret(
    view,
    context,
    position,
    row.bodyFrom,
    row.line.to,
  );
}

function dispatchPlan(
  view: EditorView,
  context: QuoteContext,
  plan: QuoteEditPlan,
  userEvent: string,
): void {
  const effects: StateEffect<unknown>[] = [];
  const records = quoteCreatedBodies(view.state);
  for (const index of plan.consumedBodies)
    effects.push(
      consumeCreatedQuoteBody.of(records.indexOf(context.createdBodies[index])),
    );
  if (plan.createdBodies.length)
    effects.push(registerCreatedQuoteBodies.of(plan.createdBodies));
  if (plan.outerParagraphAnchor !== null)
    effects.push(registerEmptyBody.of(plan.outerParagraphAnchor));
  if (plan.outerListBody !== null)
    effects.push(registerCreatedListBodies.of([plan.outerListBody]));
  view.dispatch({
    changes: plan.changes.map((change) => ({
      ...change,
      insert: Text.of(change.insert.split("\n")),
    })),
    selection: plan.selection,
    effects,
    annotations: [
      Transaction.userEvent.of(userEvent),
      ...(userEvent === "input.type" ? [] : [isolateHistory.of("full")]),
    ],
    scrollIntoView: true,
  });
}

export function runQuoteEnter(
  view: EditorView,
  operation: "enter" | "shift-enter",
): boolean {
  if (!canEdit(view)) return false;
  const context = quoteContext(view.state);
  const selection = view.state.selection.main;
  const position = selection.from;
  if (!context) return false;
  const draft = quoteDraftAt(view.state);
  if (selection.empty && draft?.owner === null) {
    const line = view.state.doc.lineAt(draft.markerFrom);
    if (
      line.from <= position &&
      position <= line.to &&
      (line.to === draft.markerFrom + 1 ||
        allowsParagraphCaret(view, context, position, line.from, line.to))
    ) {
      const insert = operation === "enter" ? "\n\n" : "\n";
      const caret = position + insert.length;
      dispatchPlan(
        view,
        context,
        finishQuotePlan(
          [{ from: position, to: position, insert }],
          caret,
          [],
          [],
          caret,
        ),
        "input",
      );
      return true;
    }
  }
  if (
    !allowsCaret(view, context, position) ||
    !allowsCaret(view, context, selection.to)
  )
    return false;
  const plan = planQuoteEnter(
    context.model,
    position,
    operation,
    context.createdBodies,
    listContext(view.state)?.model ?? null,
    selection.to,
  );
  if (!plan) return false;
  dispatchPlan(view, context, plan, "input");
  return true;
}

export function runQuoteReplace(
  view: EditorView,
  insert: string,
  userEvent = "input.type",
  selection: QuoteSelection = view.state.selection.main,
): boolean {
  if (!canEdit(view)) return false;
  const context = quoteContext(view.state);
  if (
    !context ||
    !allowsCaret(view, context, selection.anchor) ||
    !allowsCaret(view, context, selection.head)
  )
    return false;
  const plan = planQuoteReplace(
    context.model,
    selection,
    insert,
    context.createdBodies,
  );
  if (!plan) return false;
  dispatchPlan(view, context, plan, userEvent);
  return true;
}

function runQuoteTab(view: EditorView): boolean {
  if (!canEdit(view)) return false;
  const { empty, head } = view.state.selection.main;
  const context = quoteContext(view.state);
  if (!empty || !context || !allowsCaret(view, context, head)) return false;
  const row = quoteBodyRowAt(context, head)!;
  const change = bodyTabInsertion(view.state.doc, row.bodyFrom, head);
  return runQuoteReplace(view, change.insert, "input", {
    anchor: change.from,
    head: change.from,
  });
}

export function runQuoteDelete(
  view: EditorView,
  direction: "backward" | "forward",
): boolean {
  if (!canEdit(view)) return false;
  const selection = view.state.selection.main;
  if (!selection.empty) return runQuoteReplace(view, "", `delete.${direction}`);
  const context = quoteContext(view.state);
  if (!context || !allowsCaret(view, context, selection.head)) return false;
  const plan =
    (direction === "backward"
      ? planQuoteEmptyBackspace(
          context.model,
          selection.head,
          context.createdBodies,
          listContext(view.state)?.model ?? null,
        )
      : null) ??
    planQuoteDelete(
      context.model,
      selection.head,
      direction,
      context.createdBodies,
    );
  if (plan) dispatchPlan(view, context, plan, `delete.${direction}`);
  return true;
}

export { createQuoteCommonExtension } from "./state";

export function createQuoteEditingExtension(
  onError: (error: unknown) => void,
): Extension {
  const edit =
    (command: (view: EditorView) => boolean) => (view: EditorView) => {
      if (!view.state.readOnly) return command(view);
      const position = view.state.selection.main.head;
      const draft = quoteDraftAt(view.state);
      return (
        !!(
          draft &&
          view.state.doc.lineAt(draft.markerFrom).from ===
            view.state.doc.lineAt(position).from
        ) ||
        !!quoteContext(view.state)?.rows.some(
          (row) => row.line.from <= position && position <= row.line.to,
        )
      );
    };
  return [
    createQuoteStateExtension(),
    createQuoteDraftLiveExtension(),
    createQuotePresentationExtension(),
    createQuoteInputExtension(onError),
    createQuoteNavigationExtension(),
    Prec.highest(
      keymap.of([
        { key: "Tab", run: edit(runQuoteTab) },
        { key: "Enter", run: edit((view) => runQuoteEnter(view, "enter")) },
        {
          key: "Shift-Enter",
          run: edit((view) => runQuoteEnter(view, "shift-enter")),
        },
        {
          key: "Backspace",
          run: edit((view) => runQuoteDelete(view, "backward")),
        },
        { key: "Delete", run: edit((view) => runQuoteDelete(view, "forward")) },
      ]),
    ),
  ];
}
