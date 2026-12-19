import { EditorSelection, Prec, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  createExactPasteExtension,
  ownsEditorInputTarget,
} from "../../interaction/exactPaste";
import { mathBodyText } from "../../../markdown/mathSource";
import { mathInputComposing, mathSelectionContext, runMathReplace } from ".";
import { mathContext } from "./context";
import { mathDraftAt } from "./draft";
import { serializeMathSelection } from "./clipboard";
import { mathLiveEnabled } from "./state";
import { finishMathPlan } from "./editPlan";
import { dispatchMathPlan } from "./transaction";

export function createMathInputExtension(
  onError: (error: unknown) => void,
): Extension {
  const intersects = (view: EditorView) => {
    if (
      !view.state.facet(mathLiveEnabled) ||
      view.state.selection.ranges.length !== 1
    )
      return false;
    const selection = view.state.selection.main;
    return (
      !!mathSelectionContext(view) ||
      !!mathDraftAt(view.state) ||
      !!mathContext(view.state)?.expressions.some(
        (value) =>
          value.editable &&
          value.syntax.from < selection.to &&
          selection.from < value.syntax.to,
      )
    );
  };
  const clipboard = (
    event: ClipboardEvent,
    view: EditorView,
    cut: boolean,
  ): boolean => {
    if (!ownsEditorInputTarget(view, event.target) || !intersects(view))
      return false;
    const selection = view.state.selection.main;
    const context = mathSelectionContext(view);
    if (
      selection.empty &&
      (!context || mathBodyText(context.model, context.expression) !== "")
    )
      return false;
    event.preventDefault();
    try {
      if (!event.clipboardData)
        throw new Error("Copy not applied: clipboard data is unavailable.");
      event.clipboardData.setData(
        "text/plain",
        context
          ? serializeMathSelection(context.model, selection)!
          : view.state.doc.sliceString(selection.from, selection.to, "\n"),
      );
    } catch (error) {
      onError(error);
      return true;
    }
    if (
      !cut ||
      selection.empty ||
      view.state.readOnly ||
      mathInputComposing(view)
    )
      return true;
    if (!runMathReplace(view, "", "delete.cut"))
      dispatchMathPlan(
        view,
        finishMathPlan(
          [{ from: selection.from, to: selection.to, insert: "" }],
          selection.from,
        ),
        "delete.cut",
      );
    return true;
  };
  return [
    createExactPasteExtension(
      onError,
      (view, text) =>
        mathInputComposing(view) || runMathReplace(view, text, "input.paste"),
      (view) =>
        view.state.facet(mathLiveEnabled) &&
        (mathInputComposing(view) || intersects(view)),
    ),
    Prec.highest(
      EditorView.inputHandler.of((view, from, to, text) =>
        runMathReplace(
          view,
          text,
          "input.type",
          EditorSelection.range(from, to),
        ),
      ),
    ),
    Prec.highest(
      EditorView.domEventHandlers({
        copy: (event, view) => clipboard(event as ClipboardEvent, view, false),
        cut: (event, view) => clipboard(event as ClipboardEvent, view, true),
      }),
    ),
  ];
}
