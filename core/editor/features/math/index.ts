import { Prec, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { mathBodyAt, type MathSourceModel } from "../../../markdown/mathSource";
import { ownsEditorInputTarget } from "../../interaction/exactPaste";
import { listNavigationComposing } from "../structuredList/navigation";
import { quoteComposing, quoteLiveEnabled } from "../quote/draft";
import { mathContext } from "./context";
import { createMathDraftLiveExtension, runMathDraftEnter } from "./draft";
import type { MathSelection } from "./editPlan";
import { planMathDelete, planMathEnter, planMathReplace } from "./operations";
import {
  createMathCommonExtension,
  mathLiveEnabled,
  mathVirtualBodyAt,
} from "./state";
import { dispatchMathPlan } from "./transaction";
import { createMathInputExtension } from "./input";
import { runMathNavigation, type MathNavigation } from "./navigation";

export function mathInputComposing(view: EditorView): boolean {
  return (
    view.composing ||
    view.compositionStarted ||
    listNavigationComposing(view.state) ||
    (view.state.facet(quoteLiveEnabled) && quoteComposing(view.state))
  );
}

export function mathSelectionContext(
  view: EditorView,
  selection: MathSelection = view.state.selection.main,
): { model: MathSourceModel; expression: number } | null {
  if (
    !view.state.facet(mathLiveEnabled) ||
    view.state.selection.ranges.length !== 1
  )
    return null;
  const model = mathContext(view.state);
  if (!model) return null;
  const first = mathBodyAt(model, selection.anchor),
    last = mathBodyAt(model, selection.head);
  if (
    first &&
    last &&
    first.expression === last.expression &&
    model.expressions[first.expression].editable
  )
    return { model, expression: first.expression };
  const virtual =
    selection.anchor === selection.head &&
    mathVirtualBodyAt(view.state, selection.head);
  return virtual ? { model, expression: virtual.expression } : null;
}

export function runMathReplace(
  view: EditorView,
  text: string,
  userEvent = "input.type",
  selection: MathSelection = view.state.selection.main,
): boolean {
  if (mathInputComposing(view)) return false;
  const context = mathSelectionContext(view, selection);
  if (!context) return false;
  const plan = planMathReplace(
    context.model,
    context.expression,
    selection,
    text.replace(/\r\n?/g, "\n"),
  );
  if (!plan) return false;
  if (!view.state.readOnly && plan.changes.length)
    dispatchMathPlan(view, plan, userEvent);
  return true;
}
export function runMathEnter(view: EditorView): boolean {
  if (runMathDraftEnter(view)) return true;
  if (mathInputComposing(view)) return false;
  const context = mathSelectionContext(view);
  if (!context) return false;
  const plan = planMathEnter(
    context.model,
    context.expression,
    view.state.selection.main,
  );
  if (!plan) return false;
  if (!view.state.readOnly && plan.changes.length) dispatchMathPlan(view, plan);
  return true;
}
export function runMathDelete(view: EditorView, forward: boolean): boolean {
  if (mathInputComposing(view)) return false;
  const context = mathSelectionContext(view);
  if (!context) return false;
  const plan = planMathDelete(
    context.model,
    context.expression,
    view.state.selection.main,
    forward,
  );
  if (!plan) return false;
  if (!view.state.readOnly && plan.changes.length)
    dispatchMathPlan(
      view,
      plan,
      forward ? "delete.forward" : "delete.backward",
    );
  return true;
}
export function runMathSelectAll(view: EditorView): boolean {
  if (mathInputComposing(view)) return false;
  const context = mathSelectionContext(view);
  if (!context || !context.model.expressions[context.expression].display)
    return false;
  const rows = context.model.expressions[context.expression].rows;
  if (rows.length)
    view.dispatch({
      selection: {
        anchor: rows[0].partialTab?.from ?? rows[0].body.from,
        head: rows.at(-1)!.body.to,
      },
      userEvent: "select",
    });
  return true;
}
export function createMathEditingExtension(
  onError: (error: unknown) => void,
): Extension {
  return [
    createMathCommonExtension(),
    mathLiveEnabled.of(true),
    createMathDraftLiveExtension(),
    createMathInputExtension(onError),
    Prec.highest(
      EditorView.domEventHandlers({
        keydown(rawEvent, view) {
          const event = rawEvent as KeyboardEvent;
          if (!ownsEditorInputTarget(view, event.target)) return false;
          if (
            event.altKey ||
            ((event.ctrlKey || event.metaKey) &&
              event.key.toLowerCase() !== "a")
          )
            return false;
          if (
            (event.ctrlKey || event.metaKey) &&
            event.key.toLowerCase() === "a"
          )
            return runMathSelectAll(view);
          if (event.key === "Enter") return runMathEnter(view);
          if (event.key === "Backspace" || event.key === "Delete")
            return runMathDelete(view, event.key === "Delete");
          if (
            event.key === "Tab" &&
            !event.shiftKey &&
            !view.dom.querySelector(".cm-tooltip-autocomplete")
          )
            return runMathReplace(view, "\t");
          const operation =
            event.key === "Home"
              ? "home"
              : event.key === "End"
                ? "end"
                : event.key.startsWith("Arrow")
                  ? event.key.slice(5).toLowerCase()
                  : null;
          if (
            operation &&
            ["home", "end", "left", "right", "up", "down"].includes(operation)
          )
            return runMathNavigation(
              view,
              operation as MathNavigation,
              event.shiftKey,
            );
          return false;
        },
      }),
    ),
  ];
}
export { createMathCommonExtension } from "./state";
