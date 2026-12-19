import { isolateHistory } from "@codemirror/commands";
import { EditorSelection, Prec, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { ownsEditorInputTarget } from "../../interaction/exactPaste";
import { readPastedMarkdown } from "../../interaction/smartPaste";
import { runQuoteReplace } from ".";
import { quoteContext } from "./context";
import { quoteComposing } from "./draft";
import { listContext } from "../structuredList/context";
import { serializeListSelection } from "../structuredList/clipboard";

export function createQuoteInputExtension(
  onError: (error: unknown) => void,
): Extension {
  const clipboard = (
    event: ClipboardEvent,
    view: EditorView,
    cut: boolean,
  ): boolean => {
    if (!ownsEditorInputTarget(view, event.target)) return false;
    const selection = view.state.selection.main;
    const context = quoteContext(view.state);
    if (
      !context ||
      selection.empty ||
      view.state.selection.ranges.length !== 1 ||
      !context.model.quotes.some(
        (quote) =>
          !quote.listAncestor &&
          quote.syntax.from < selection.to &&
          selection.from < quote.syntax.to,
      )
    )
      return false;
    event.preventDefault();
    try {
      if (!event.clipboardData)
        throw new Error("Copy not applied: clipboard data is unavailable.");
      const list = listContext(view.state);
      event.clipboardData.setData(
        "text/plain",
        list
          ? serializeListSelection(list.model, selection)
          : view.state.doc.sliceString(selection.from, selection.to, "\n"),
      );
    } catch (error) {
      onError(error);
      return true;
    }
    if (
      !cut ||
      view.state.readOnly ||
      view.composing ||
      view.compositionStarted ||
      quoteComposing(view.state)
    )
      return true;
    if (!runQuoteReplace(view, "", "delete.cut"))
      view.dispatch({
        changes: { from: selection.from, to: selection.to },
        selection: { anchor: selection.from },
        userEvent: "delete.cut",
        annotations: isolateHistory.of("full"),
        scrollIntoView: true,
      });
    return true;
  };
  return [
    Prec.highest(
      EditorView.inputHandler.of((view, from, to, text) =>
        runQuoteReplace(
          view,
          text,
          "input.type",
          EditorSelection.range(from, to),
        ),
      ),
    ),
    Prec.highest(
      EditorView.domEventHandlers({
        paste(event, view) {
          if (!ownsEditorInputTarget(view, event.target)) return false;
          const data = (event as ClipboardEvent).clipboardData;
          if (!data) return false;
          const source = readPastedMarkdown(view.state, data, "live");
          if (
            source === undefined ||
            !runQuoteReplace(view, source, "input.paste")
          )
            return false;
          event.preventDefault();
          return true;
        },
        copy: (event, view) => clipboard(event as ClipboardEvent, view, false),
        cut: (event, view) => clipboard(event as ClipboardEvent, view, true),
      }),
    ),
  ];
}
