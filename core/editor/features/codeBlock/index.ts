import { Prec, type Extension } from "@codemirror/state";
import { keymap, type EditorView } from "@codemirror/view";
import type { CodeSelection } from "./editPlan";
import type { CodeBlockModel } from "./model";
import { codeContext } from "./context";
import { codeBodyAt } from "./sourceModel";
import { planCodeDelete, planCodeReplace } from "./operations";
import { dispatchCodePlan } from "./transaction";
import {
  codeLiveEnabled,
  codeVirtualBodyAt,
  createCodeBlockCommonExtension,
} from "./state";
import { createCodeBlockInputExtension } from "./input";
import { listNavigationComposing } from "../structuredList/navigation";
import { quoteComposing, quoteLiveEnabled } from "../quote/draft";
import {
  codeDraftAt,
  createCodeBlockDraftLiveExtension,
  runCodeDraftEnter,
} from "./draft";
import {
  createCodeBlockNavigationExtension,
  runCodeGapBackspace,
} from "./navigation";

export function codeInputComposing(view: EditorView): boolean {
  return (
    view.composing ||
    view.compositionStarted ||
    listNavigationComposing(view.state) ||
    (view.state.facet(quoteLiveEnabled) && quoteComposing(view.state))
  );
}

export function codeSelectionContext(
  view: EditorView,
  selection: CodeSelection = view.state.selection.main,
): { model: CodeBlockModel; block: number } | null {
  if (
    !view.state.facet(codeLiveEnabled) ||
    view.state.selection.ranges.length !== 1
  )
    return null;
  const model = codeContext(view.state);
  if (!model) return null;
  const start = codeBodyAt(model, selection.anchor);
  const end = codeBodyAt(model, selection.head);
  const draft = codeDraftAt(view.state);
  if (start && end && start.block === end.block)
    return draft &&
      model.blocks[start.block].opening?.mark.from === draft.mark.from
      ? null
      : { model, block: start.block };
  if (
    selection.anchor !== selection.head ||
    !codeVirtualBodyAt(view.state, selection.head)
  )
    return null;
  const block = model.blocks.findIndex(
    (code) =>
      code.rows.length === 0 && code.opening?.line.to === selection.head,
  );
  return block < 0 ||
    model.blocks[block].opening?.mark.from === draft?.mark.from
    ? null
    : { model, block };
}

export function runCodeReplace(
  view: EditorView,
  text: string,
  userEvent = "input.type",
  selection: CodeSelection = view.state.selection.main,
): boolean {
  if (codeInputComposing(view)) return false;
  const context = codeSelectionContext(view, selection);
  if (!context) return false;
  const plan = planCodeReplace(
    context.model,
    selection,
    text.replace(/\r\n?/g, "\n"),
  );
  if (!plan) return false;
  if (!view.state.readOnly && plan.changes.length)
    dispatchCodePlan(view, plan, userEvent);
  return true;
}

export function runCodeEnter(view: EditorView): boolean {
  if (runCodeDraftEnter(view)) return true;
  return runCodeReplace(view, "\n", "input");
}
export function runCodeDelete(
  view: EditorView,
  direction: "backward" | "forward",
): boolean {
  if (codeInputComposing(view)) return false;
  const context = codeSelectionContext(view);
  if (!context) return direction === "backward" && runCodeGapBackspace(view);
  const plan = planCodeDelete(
    context.model,
    view.state.selection.main,
    direction,
  );
  if (!plan) return false;
  if (!view.state.readOnly && plan.changes.length)
    dispatchCodePlan(view, plan, `delete.${direction}`);
  return true;
}
export function runCodeSelectAll(view: EditorView): boolean {
  if (codeInputComposing(view)) return false;
  const context = codeSelectionContext(view);
  if (!context) return false;
  const rows = context.model.blocks[context.block].rows;
  if (!rows.length) return true;
  const first = rows[0];
  view.dispatch({
    selection: {
      anchor: first.partialTab?.from ?? first.body.from,
      head: rows[rows.length - 1].body.to,
    },
    userEvent: "select",
  });
  return true;
}
export function createCodeBlockEditingExtension(
  onError: (error: unknown) => void,
): Extension {
  return [
    createCodeBlockCommonExtension(),
    codeLiveEnabled.of(true),
    createCodeBlockDraftLiveExtension(),
    createCodeBlockInputExtension(onError),
    createCodeBlockNavigationExtension(),
    Prec.highest(
      keymap.of([
        { key: "Tab", run: (view) => runCodeReplace(view, "\t", "input") },
        { key: "Enter", run: runCodeEnter },
        { key: "Shift-Enter", run: runCodeEnter },
        { key: "Backspace", run: (view) => runCodeDelete(view, "backward") },
        { key: "Delete", run: (view) => runCodeDelete(view, "forward") },
        { key: "Mod-a", run: runCodeSelectAll },
      ]),
    ),
  ];
}

export { createCodeBlockCommonExtension } from "./state";
