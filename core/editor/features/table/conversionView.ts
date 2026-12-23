import type { EditorView } from "@codemirror/view";
import { tableContext } from "./context";
import { htmlTableContext } from "./htmlContext";
import { tableFocus } from "./state";
import { htmlTableFocus } from "./htmlState";
import { markdownTableCellView } from "./presentation";
import { htmlTableCellView } from "./htmlPresentation";
import { runTableHistory } from "./transaction";

/** Resolve the mounted destination through its logical cell, without entering editing. */
export function focusConvertedTableWrapper(
  view: EditorView,
  onError: (error: unknown) => void,
): void {
  const markdown = tableFocus(view.state),
    html = htmlTableFocus(view.state);
  let wrapper: HTMLElement | null = null;
  if (markdown) {
    const index = tableContext(view.state)!.tables.findIndex(
      (table) => table.syntax.from === markdown.tableFrom,
    );
    wrapper = markdownTableCellView(
      view,
      index,
      markdown.row,
      markdown.column,
    )!.dom.closest(".paraflow-markdown-table") as HTMLElement;
  } else if (html) {
    const index = htmlTableContext(view.state)!.tables.findIndex(
      (entry) => entry.table.syntax.from === html.tableFrom,
    );
    wrapper = htmlTableCellView(
      view,
      index,
      html.row,
      html.column,
    )!.dom.closest(".paraflow-html-table") as HTMLElement;
  }
  if (!wrapper) return;
  const destination = wrapper as Omit<HTMLElement, "onkeydown"> & {
      onkeydown: (event: KeyboardEvent) => void;
    },
    document = destination.ownerDocument!,
    active = document.activeElement;
  // Closing a toolbar removes the focused button before this microtask runs.
  // Keep the guard for a real competing focus change, while allowing the
  // normal button-to-body transition to restore the converted table focus.
  queueMicrotask(() => {
    if (
      !destination.isConnected ||
      (document.activeElement !== active &&
        document.activeElement !== document.body &&
        !active?.closest(".paraflow-table-toolbar"))
    )
      return;
    destination.tabIndex = -1;
    // CodeMirror ignores key events from the table widget itself.
    destination.onkeydown = (event) => {
      const key = event.key.toLowerCase();
      if (
        event.target !== destination ||
        event.defaultPrevented ||
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        (key !== "z" && key !== "y")
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (event.isComposing || view.composing || view.state.readOnly) return;
      try {
        if (
          runTableHistory(view, key === "y" || event.shiftKey) &&
          !view.dom.contains(document.activeElement)
        )
          view.focus();
      } catch (error) {
        onError(error);
      }
    };
    destination.focus({ preventScroll: true });
    document.getSelection()?.removeAllRanges();
  });
}
