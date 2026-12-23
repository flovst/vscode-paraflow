import type { EditorView } from "@codemirror/view";
import { tableContext } from "./context";
import { htmlTableContext } from "./htmlContext";
import { tableFocus, tableGridSelection } from "./state";
import { htmlTableFocus, htmlTableGridSelection } from "./htmlState";
import {
  runTableConversion,
  type TableConversionTarget,
} from "./conversionTransaction";
import { restoreConvertedTableFocus } from "./conversionView";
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
  let pending: { owner: TableConversionTarget; focus: ReturnType<typeof htmlTableFocus> } | null = null;
  const review = document.createElement("div");
  review.className = "paraflow-table-conversion-review";
  panel.append(review);
  function cancel() {
    if (!pending) return;
    pending = null;
    button.disabled = !available(target());
    if (toolbar.open && review.contains(document.activeElement))
      button.focus({ preventScroll: true });
    review.replaceChildren();
    host.status("");
  }
  function current() {
    return pending && toolbar.open && !panel.hidden && button.isConnected &&
      available(pending.owner) && htmlTableFocus(view.state) === pending.focus;
  }
  function refresh() {
    if (pending && !current()) cancel();
    button.disabled = !!pending || !available(target());
  }
  function show(result: ReturnType<typeof runTableConversion>, owner: TableConversionTarget) {
    if (result.kind === "applied") {
      host.close();
      restoreConvertedTableFocus(view, host.onError);
    } else if (result.kind === "confirmation") {
      pending = { owner, focus: htmlTableFocus(view.state) };
      const summary = document.createElement("div");
      summary.setAttribute("role", "alert");
      summary.textContent = [label("Conversion will make these changes:"), ...result.losses.map(loss => {
        const row = loss.row === undefined ? "" : label("Row {n}").replace("{n}", String(loss.row + 1));
        const column = loss.column === undefined ? "" : label("Column {n}").replace("{n}", String(loss.column + 1));
        return [row, column, label(loss.reason), loss.detail].filter(Boolean).join(" ");
      })].join("\n");
      const back = document.createElement("button");
      const confirm = document.createElement("button");
      for (const item of [back, confirm]) {
        item.type = "button";
        item.setAttribute("role", "menuitem");
      }
      back.textContent = label("Cancel");
      confirm.textContent = label("Force conversion to Markdown");
      back.onclick = () => {
        cancel();
        button.focus({ preventScroll: true });
      };
      confirm.onclick = () => {
        if (!confirm.isConnected || !current()) return;
        try {
          cancel();
          show(result.confirm(), owner);
        } catch (error) {
          host.onError(error);
        }
      };
      review.append(summary, back, confirm);
      host.status("");
      back.focus({ preventScroll: true });
      button.disabled = true;
    } else {
      host.status(result.kind === "rejected"
        ? label("Conversion rejected: {reason}").replace("{reason}", label(result.reason))
        : label("Conversion unavailable."));
    }
  }
  button.addEventListener("click", () => {
    if (!button.isConnected || !toolbar.open || panel.hidden || pending) return;
    try {
      const owner = target();
      if (available(owner)) show(runTableConversion(view, owner), owner);
    } catch (error) {
      host.onError(error);
    }
  });
  return { button, refresh, cancel };
}
