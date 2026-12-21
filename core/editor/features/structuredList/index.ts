import { isolateHistory } from "@codemirror/commands";
import {
  EditorSelection,
  Prec,
  Text,
  Transaction,
  type Extension,
  type StateEffect,
} from "@codemirror/state";
import { keymap, type EditorView } from "@codemirror/view";
import { registerCreatedQuoteBodies } from "../quote/state";
import { setHistorySelection } from "../../interaction/historySelection";
import { planListBackspace } from "./backspace";
import { mapListSelection, planListDelete, planListReplace } from "./bodyEdit";
import { listContext, listBodyRowAt, type ListContext } from "./context";
import type { ListEditPlan } from "./editPlan";
import { exitDeletion, registerListExit } from "./exitSpacing";
import { planListCheckbox, planListEnter } from "./enter";
import { planListIndent } from "./indent";
import {
  createListFoldingCommonExtension,
  createListFoldingLiveExtension,
} from "./folding";
import { createStructuredListInputExtension } from "./input";
import {
  createStructuredListNavigationCommonExtension,
  listNavigationComposing,
  runListNavigation,
  type ListNavigation,
} from "./navigation";
import { createStructuredListPresentationExtension } from "./presentation";
import { listPointerSelection } from "./pointer";
import { planTerminalArrowDown } from "./terminal";
import {
  consumeCreatedListBody,
  createStructuredListStateExtension,
  listCreatedBodies,
  listHistoryStep,
  registerCreatedListBodies,
} from "./state";

export { createStructuredListStateExtension } from "./state";

function canEdit(view: EditorView, allowRange = false): boolean {
  return (
    !view.state.readOnly &&
    !view.composing &&
    !view.compositionStarted &&
    !listNavigationComposing(view.state) &&
    view.state.selection.ranges.length === 1 &&
    (allowRange || view.state.selection.main.empty)
  );
}

function dispatchPlan(
  view: EditorView,
  plan: ListEditPlan,
  userEvent: string,
  options: {
    consumed?: number;
    selection?: EditorSelection;
    preserveHistorySelection?: boolean;
  } = {},
): void {
  const effects: StateEffect<unknown>[] = [];
  const selection =
    options.selection ??
    EditorSelection.single(plan.selection.anchor, plan.selection.head);
  const records = listCreatedBodies(view.state);
  const valid = listContext(view.state)!.createdBodies;
  const consumedBodies = new Set(plan.consumedBodies);
  if (options.consumed !== undefined && options.consumed >= 0)
    consumedBodies.add(options.consumed);
  for (const index of consumedBodies)
    effects.push(consumeCreatedListBody.of(records.indexOf(valid[index])));
  if (plan.createdBodies.length) {
    effects.push(registerCreatedListBodies.of(plan.createdBodies));
    const exit = plan.createdBodies.find((body) => body.markerExit && body.bodyFrom === selection.main.head);
    if (exit)
      effects.push(registerListExit.of(exit.lineFrom));
  }
  if (plan.outerQuoteBody !== null)
    effects.push(registerCreatedQuoteBodies.of([plan.outerQuoteBody]));
  if (options.preserveHistorySelection)
    effects.push(setHistorySelection.of(selection));
  view.dispatch({
    changes: plan.changes.map((change) => ({
      ...change,
      insert: Text.of(change.insert.split("\n")),
    })),
    selection,
    effects,
    annotations: [
      Transaction.userEvent.of(userEvent),
      ...(options.preserveHistorySelection && view.state.selection.main.empty
        ? [listHistoryStep.of(true)] : []),
      ...(userEvent === "input.type" ? [] : [isolateHistory.of("full")]),
    ],
    scrollIntoView: true,
  });
}

function firstEmptyItem(context: ListContext, position: number): boolean {
  const row = listBodyRowAt(context, position);
  if (!row || row.kind !== "marker" || row.body.from !== position || row.body.to !== position) return false;
  const item = context.model.items[row.item];
  const group = context.model.groups[item.group];
  return !item.containerPath.length && item.owned.to === row.line.to &&
    group.items[0] === row.item && group.items.length > 1;
}

export function runListEnter(
  view: EditorView,
  operation: "enter" | "shift-enter",
): boolean {
  if (!canEdit(view)) return false;
  const context = listContext(view.state);
  if (!context) return false;
  const position = view.state.selection.main.head;
  if (operation === "enter" && firstEmptyItem(context, position))
    return runListIndent(view, "shift-tab");
  const bodies = context.createdBodies;
  const plan = planListEnter(
    context.model,
    position,
    operation,
    bodies,
    context.excluded,
  );
  if (!plan) return false;
  const line = view.state.doc.lineAt(position);
  const consumed = bodies.findIndex(
    (body) =>
      body.lineFrom === line.from &&
      body.bodyFrom <= position &&
      position <= line.to,
  );
  dispatchPlan(view, plan, "input", {
    consumed,
    preserveHistorySelection: true,
  });
  return true;
}

export function runListBackspace(view: EditorView): boolean {
  if (!canEdit(view)) return false;
  const context = listContext(view.state);
  if (!context) return false;
  if (firstEmptyItem(context, view.state.selection.main.head))
    return runListIndent(view, "shift-tab");
  const row = listBodyRowAt(context, view.state.selection.main.head);
  if (row?.kind === "additional" && row.body.from === view.state.selection.main.head &&
      row.body.from === row.body.to) {
    const change = exitDeletion(view.state, row.line.from);
    if (change) {
      const previous = context.rows.findLast((entry) => entry.line.to <= change.from);
      const head = previous?.body.to ?? change.from;
      dispatchPlan(view, {
        changes: [change],
        selection: { anchor: head, head },
        createdBodies: [],
        outerQuoteBody: null,
      }, "delete.backward", { preserveHistorySelection: true });
      return true;
    }
  }
  const plan = planListBackspace(
    context.model,
    view.state.selection.main.head,
    context.createdBodies,
    context.excluded,
  );
  if (!plan) return false;
  dispatchPlan(view, plan, "delete.backward", {
    preserveHistorySelection: true,
  });
  return true;
}

export function runListCheckbox(view: EditorView, position: number): boolean {
  if (!canEdit(view, true)) return false;
  const context = listContext(view.state);
  if (!context) return false;
  const plan = planListCheckbox(
    context.model,
    position,
    view.state.selection.main,
    context.excluded,
  );
  if (!plan) return false;
  dispatchPlan(view, plan, "input", { selection: view.state.selection });
  return true;
}

export function runListIndent(
  view: EditorView,
  operation: "tab" | "shift-tab",
): boolean {
  if (!canEdit(view, true)) return false;
  const context = listContext(view.state);
  if (!context) return false;
  const plan = planListIndent(
    context.model,
    view.state.selection.main,
    operation,
    context.createdBodies,
    context.excluded,
  );
  if (!plan) return false;
  dispatchPlan(view, plan, "input", { preserveHistorySelection: true });
  return true;
}

export function runListReplace(
  view: EditorView,
  insert: string,
  userEvent = "input.type",
  selection = view.state.selection.main,
): boolean {
  if (!canEdit(view, true)) return false;
  const context = listContext(view.state);
  if (!context) return false;
  const mapped = mapListSelection(context.model, selection);
  if (mapped.anchor === mapped.head && insert === "" && !selection.empty)
    return true;
  const plan = planListReplace(
    context.model,
    selection,
    insert,
    context.createdBodies,
    context.excluded,
  );
  if (!plan) {
    if (mapped.anchor === selection.anchor && mapped.head === selection.head)
      return false;
    const from = Math.min(mapped.anchor, mapped.head);
    view.dispatch({
      changes: {
        from,
        to: Math.max(mapped.anchor, mapped.head),
        insert: Text.of(insert.split("\n")),
      },
      selection: { anchor: from + insert.length },
      annotations: [
        Transaction.userEvent.of(userEvent),
        ...(userEvent === "input.type" ? [] : [isolateHistory.of("full")]),
      ],
      scrollIntoView: true,
    });
    return true;
  }
  dispatchPlan(view, plan, userEvent);
  return true;
}

export function runListDelete(
  view: EditorView,
  direction: "backward" | "forward",
): boolean {
  if (!canEdit(view, true)) return false;
  const selection = view.state.selection.main;
  const userEvent = `delete.${direction}`;
  if (!selection.empty) return runListReplace(view, "", userEvent);
  const context = listContext(view.state);
  if (!context) return false;
  if (direction === "backward" && runListBackspace(view)) return true;
  const plan = planListDelete(
    context.model,
    context.tree,
    selection.head,
    direction,
    context.createdBodies,
    context.excluded,
  );
  if (plan) {
    dispatchPlan(view, plan, userEvent, {
      preserveHistorySelection: plan.changes.some(
        (change) => change.from <= selection.head && selection.head < change.to,
      ),
    });
    return true;
  }
  // An owned but unsupported boundary must not fall through to deleting a
  // hidden prefix or joining a code/math block with ordinary list content.
  const row = listBodyRowAt(context, selection.head);
  return (
    row !== null &&
    row.body.from <= selection.head &&
    selection.head <= row.body.to
  );
}

const common: Extension = [
  createStructuredListStateExtension(),
  createStructuredListNavigationCommonExtension(),
  createListFoldingCommonExtension(),
];

export function createStructuredListCommonExtension(): Extension {
  return common;
}

export function createStructuredListEditingExtension(
  onError: (error: unknown) => void,
): Extension {
  const edit =
    (command: (view: EditorView) => boolean) => (view: EditorView) =>
      view.state.readOnly
        ? !!listContext(view.state)?.model.items.some(
            (item) =>
              item.owned.from <= view.state.selection.main.head &&
              view.state.selection.main.head <= item.owned.to,
          )
        : command(view);
  const directions: [string, ListNavigation][] = [
    ["Home", "home"],
    ["End", "end"],
    ["ArrowLeft", "left"],
    ["ArrowRight", "right"],
    ["ArrowUp", "up"],
    ["ArrowDown", "down"],
  ];
  return [
    common,
    createStructuredListPresentationExtension(runListCheckbox),
    listPointerSelection,
    createListFoldingLiveExtension(),
    createStructuredListInputExtension(onError),
    Prec.highest(
      keymap.of([
        { key: "Enter", run: edit((view) => runListEnter(view, "enter")) },
        {
          key: "Shift-Enter",
          run: edit((view) => runListEnter(view, "shift-enter")),
        },
        {
          key: "Backspace",
          run: edit((view) => runListDelete(view, "backward")),
        },
        { key: "Delete", run: edit((view) => runListDelete(view, "forward")) },
        { key: "Tab", run: edit((view) => runListIndent(view, "tab")) },
        {
          key: "Shift-Tab",
          run: edit((view) => runListIndent(view, "shift-tab")),
        },
        ...directions.map(([key, operation]) => ({
          key,
          run: (view: EditorView) => {
            if (operation === "down") {
              const terminal = planTerminalArrowDown(view);
              if (terminal) {
                view.dispatch(terminal);
                return true;
              }
            }
            return runListNavigation(view, operation);
          },
          shift: (view: EditorView) => runListNavigation(view, operation, true),
        })),
      ]),
    ),
  ];
}
