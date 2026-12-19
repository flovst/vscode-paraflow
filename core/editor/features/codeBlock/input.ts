import { EditorSelection, Prec, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  createExactPasteExtension,
  ownsEditorInputTarget,
} from "../../interaction/exactPaste";
import { codeContext } from "./context";
import { codeLiveEnabled } from "./state";
import { serializeCodeSelection } from "./clipboard";
import { codeBodyText } from "./sourceModel";
import { codeInputComposing, codeSelectionContext, runCodeReplace } from ".";
import { dispatchCodePlan } from "./transaction";
import { finishCodePlan } from "./editPlan";

export function createCodeBlockInputExtension(
  onError: (error: unknown) => void,
): Extension {
  const clipboard = (
    event: ClipboardEvent,
    view: EditorView,
    cut: boolean,
  ): boolean => {
    if (
      !ownsEditorInputTarget(view, event.target) ||
      !view.state.facet(codeLiveEnabled) ||
      view.state.selection.ranges.length !== 1
    )
      return false;
    const selection = view.state.selection.main;
    const model = codeContext(view.state);
    if (!model) return false;
    const context = codeSelectionContext(view);
    if (
      selection.empty &&
      (!context || codeBodyText(model, context.block) !== "")
    )
      return false;
    if (
      !context &&
      !model.blocks.some(
        (block) =>
          block.syntax.from < selection.to && selection.from < block.syntax.to,
      )
    )
      return false;
    event.preventDefault();
    const text = context ? serializeCodeSelection(model, selection) : null;
    try {
      if (!event.clipboardData)
        throw new Error("Copy not applied: clipboard data is unavailable.");
      event.clipboardData.setData(
        "text/plain",
        text ?? view.state.doc.sliceString(selection.from, selection.to, "\n"),
      );
    } catch (error) {
      onError(error);
      return true;
    }
    if (
      !cut ||
      view.state.readOnly ||
      codeInputComposing(view) ||
      selection.empty
    )
      return true;
    if (!runCodeReplace(view, "", "delete.cut"))
      dispatchCodePlan(
        view,
        finishCodePlan(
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
        codeInputComposing(view) || runCodeReplace(view, text, "input.paste"),
      (view) => {
        if (!view.state.facet(codeLiveEnabled)) return false;
        if (codeInputComposing(view) || codeSelectionContext(view)) return true;
        const selection = view.state.selection.main;
        return !!codeContext(view.state)?.blocks.some(
          (block) =>
            block.syntax.from <= selection.to &&
            selection.from <= block.syntax.to,
        );
      },
    ),
    Prec.highest(
      EditorView.inputHandler.of((view, from, to, text) =>
        runCodeReplace(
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
