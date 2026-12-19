import type { EditorView } from "@codemirror/view";
import { tableContext } from "./context";
import { htmlTableContext } from "./htmlContext";
import { tableFocus, tableGridSelection } from "./state";
import { htmlTableFocus, htmlTableGridSelection } from "./htmlState";
import {
  runTableConversion,
  type TableConversionTarget,
} from "./conversionTransaction";
import { focusConvertedTableWrapper } from "./conversionView";
import { tableLabel } from "./labels";

export function createTableConversionControls(
  view: EditorView,
  toolbar: HTMLDetailsElement,
  panel: HTMLElement,
  target: () => TableConversionTarget,
  host: {
    composing(): boolean;
    otherPending?: () => boolean;
    status(message: string): void;
    close(): void;
    onError(error: unknown): void;
  },
) {
  const document = toolbar.ownerDocument!;
  const label = (value: string) => tableLabel(document, value);
  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute("role", "menuitem");
  button.textContent = label(
    target().kind === "markdown" ? "Convert to HTML" : "Convert to Markdown",
  );
  panel.append(button);

  function available(owner: TableConversionTarget) {
    const state = view.state;
    if (
      state.readOnly ||
      view.composing ||
      host.composing() ||
      host.otherPending?.() ||
      tableGridSelection(state) ||
      htmlTableGridSelection(state)
    )
      return false;
    if (owner.kind === "markdown")
      return (
        tableContext(state) === owner.target.model &&
        tableFocus(state)?.tableFrom ===
          owner.target.model.tables[owner.target.table].syntax.from &&
        !htmlTableFocus(state)
      );
    return (
      htmlTableContext(state) === owner.target.context &&
      htmlTableFocus(state)?.tableFrom ===
        owner.target.context.tables[owner.target.table].table.syntax.from &&
      !tableFocus(state)
    );
  }
  function refresh() {
    button.disabled = !available(target());
  }
  button.addEventListener("click", () => {
    if (!button.isConnected || !toolbar.open || panel.hidden) return;
    try {
      const owner = target();
      if (!available(owner)) return;
      const result = runTableConversion(view, owner);
      if (result.kind === "applied") {
        host.close();
        focusConvertedTableWrapper(view, host.onError);
      } else {
        host.status(
          result.kind === "rejected"
            ? label("Conversion rejected: {reason}").replace(
                "{reason}",
                label(result.reason),
              )
            : label("Conversion unavailable."),
        );
      }
    } catch (error) {
      host.onError(error);
    }
  });
  return { button, refresh };
}
