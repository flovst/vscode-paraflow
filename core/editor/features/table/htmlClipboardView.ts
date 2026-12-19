import type { EditorView } from "@codemirror/view";
import { htmlTableRangeClipboard } from "./htmlClipboard";
import { htmlTableContext, htmlTableResources } from "./htmlContext";
import { htmlTableGridBounds, htmlTableGridSelection } from "./htmlState";
import type { HtmlTableView } from "./htmlTableView";
import type { HtmlTableTarget } from "./htmlTransaction";

export function createHtmlTableRangeClipboard(
  view: EditorView,
  grid: HtmlTableView,
  getTarget: () => HtmlTableTarget,
  onError: (error: unknown) => void,
): { destroy(): void } {
  const document = grid.dom.ownerDocument!;
  let destroyed = false;

  function copy(raw: Event) {
    const event = raw as ClipboardEvent;
    if (
      destroyed ||
      !grid.dom.isConnected ||
      !event.cancelable ||
      event.defaultPrevented ||
      document.activeElement !== grid.dom
    )
      return;
    const node = event.target as Node | null;
    if (
      node !== view.dom &&
      node !== view.contentDOM &&
      node !== document.body &&
      (!node || !grid.dom.contains(node))
    )
      return;
    const element =
      node?.nodeType === 1 ? (node as Element) : node?.parentElement;
    if (element?.closest(".paraflow-table-toolbar")) return;
    const target = getTarget(),
      context = htmlTableContext(view.state);
    if (
      !context ||
      target.context !== context ||
      context.source !== view.state.doc ||
      view.state.facet(htmlTableResources) !== context.resources
    )
      return;
    const entry = context.tables[target.table];
    if (entry?.kind !== "table") return;
    const range = htmlTableGridSelection(view.state);
    if (!range || range.tableFrom !== entry.table.syntax.from) return;
    if (
      view.composing ||
      entry.content.grid.anchors.some(
        (origin) => grid.cell(origin.row, origin.column).composing,
      )
    )
      return;
    if (
      node &&
      entry.content.grid.anchors.some((origin) =>
        grid.cell(origin.row, origin.column).dom.contains(node),
      )
    )
      return;

    event.preventDefault();
    event.stopPropagation();
    try {
      const result = htmlTableRangeClipboard(
        entry.content,
        htmlTableGridBounds(view.state)!,
        context.resources,
      );
      if (result.kind === "rejected")
        throw Error(`EDITOR_HTML_TABLE_CLIPBOARD: ${result.reason}`);
      if (!event.clipboardData)
        throw Error("EDITOR_HTML_TABLE_CLIPBOARD: missing data");
      event.clipboardData.setData("text/html", result.html);
      event.clipboardData.setData("text/plain", result.plain);
    } catch (error) {
      onError(error);
    }
  }

  document.addEventListener("copy", copy, true);
  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      document.removeEventListener("copy", copy, true);
    },
  };
}
