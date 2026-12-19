import { isolateHistory } from "@codemirror/commands";
import { Prec, Text, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { readPastedMarkdown } from "./smartPaste";

export function ownsEditorInputTarget(
  view: EditorView,
  target: EventTarget | null,
): boolean {
  for (let node = target as Node | null; node; node = node.parentNode) {
    if (node === view.contentDOM) return true;
    if (node.nodeType !== 1) continue;
    const element = node as Element;
    if (
      /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName) ||
      element.hasAttribute("contenteditable")
    ) {
      return false;
    }
  }
  return false;
}

export function createExactPasteExtension(
  onError: (error: unknown) => void,
  replace?: (view: EditorView, text: string) => boolean,
  owns?: (view: EditorView) => boolean,
  mode?: "source" | "live",
): Extension {
  return Prec.highest(
    EditorView.domEventHandlers({
      paste(event, view) {
        if (!ownsEditorInputTarget(view, event.target)) return false;
        if (owns && !owns(view)) return false;
        event.preventDefault();
        if (view.state.readOnly || view.compositionStarted || view.composing)
          return true;

        let source: string;
        try {
          const data = (event as ClipboardEvent).clipboardData;
          if (data === null)
            throw new Error(
              "Paste not applied: clipboard data is unavailable.",
            );
          const read = readPastedMarkdown(view.state, data, mode);
          if (read === undefined)
            throw new Error(
              "Paste not applied: clipboard contains no supported text.",
            );
          source = read;
        } catch (error) {
          onError(error);
          return true;
        }
        if (replace?.(view, source)) return true;
        const text = Text.of(source.split("\n"));
        view.dispatch({
          ...view.state.replaceSelection(text),
          userEvent: "input.paste",
          annotations: isolateHistory.of("full"),
          scrollIntoView: true,
        });
        return true;
      },
    }),
  );
}
