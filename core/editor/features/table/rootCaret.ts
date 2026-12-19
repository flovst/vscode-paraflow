import { EditorView, ViewPlugin } from "@codemirror/view";
import { tableContext } from "./context";
import { htmlTableContext } from "./htmlContext";
import { focusMarkdownTable, markdownTableCellView } from "./presentation";
import { focusHtmlTable, htmlTableCellView } from "./htmlPresentation";
import { tablePresentationOwnsLine, tablePresentationVisible, tableVisibleInContainers } from "./presentationState";

/** Resolve a click beside a table before the browser places a DOM caret next
 * to its non-editable block. Keep ordinary cells, toolbars and paragraphs with
 * their existing pointer handlers. */
export function focusTableMargin(view: EditorView, event: PointerEvent): { anchor: number; block: Element; after: boolean } | null {
  const target = event.target as HTMLElement | null;
  if (target !== view.contentDOM && target !== view.scrollDOM &&
      !target?.matches('.paraflow-table-block, .paraflow-markdown-table, .paraflow-html-table')) return null;
  const inputs = [];
  const model = tableContext(view.state);
  for (let table = 0; model && table < model.tables.length; table++) {
    if (!tablePresentationVisible(view.state, table)) continue;
    for (let row = 0; row < model.tables[table].rows.length; row++)
      for (let column = 0; column < model.tables[table].rows[row].cells.length; column++) {
        const input = markdownTableCellView(view, table, row, column);
        if (input) inputs.push({ input, syntax: model.tables[table].syntax });
      }
  }
  const html = htmlTableContext(view.state);
  for (let table = 0; html && table < html.tables.length; table++) {
    const entry = html.tables[table];
    if (entry.kind !== "table" || !tableVisibleInContainers(view.state, entry.table.syntax)) continue;
    for (const cell of entry.content.grid.anchors) {
      const input = htmlTableCellView(view, table, cell.row, cell.column);
      if (input) inputs.push({ input, syntax: entry.table.syntax });
    }
  }
  let nearest: typeof inputs[number] | undefined, distance = Infinity;
  for (const candidate of inputs) {
    const { input } = candidate;
    const box = input.dom.closest('td, th')!.getBoundingClientRect();
    if (!box.height || event.clientY < box.top || event.clientY >= box.bottom) continue;
    const next = Math.max(box.left - event.clientX, 0, event.clientX - box.right);
    if (next < distance) { nearest = candidate; distance = next; }
  }
  if (!nearest) return null;
  const box = nearest.input.dom.getBoundingClientRect();
  if (!nearest.input.focusAtPoint(Math.max(box.left + 1, Math.min(box.right - 1, event.clientX)),
    Math.max(box.top + 1, Math.min(box.bottom - 1, event.clientY)))) return null;
  // Dragging from the outer margin selects the table as a block. An anchor
  // inside hidden source would place the DOM range after the entire widget.
  const after = event.clientX > box.right;
  return { anchor: after ? nearest.syntax.to : nearest.syntax.from,
    block: nearest.input.dom.closest('.paraflow-table-block, .paraflow-html-table')!, after };
}

/** A rendered table owns its source positions. A collapsed root selection at
 * a replacement edge otherwise draws a caret as tall as the entire widget and
 * inserts into table markup. Give that selection to the nearest cell instead.
 * Range selections (including drags across tables) remain owned by the root. */
function restoreTableCaret(view: EditorView) {
  const { state } = view, selection = state.selection.main;
  if (view.composing || state.readOnly || !selection.empty || state.selection.ranges.length !== 1 ||
      view.dom.ownerDocument.activeElement !== view.contentDOM) return;
  const position = selection.head;
  const contains = (range: { from: number; to: number }) =>
    state.doc.lineAt(range.from).from <= position && position <= state.doc.lineAt(range.to).to;
  const distance = (body: { from: number; to: number }) => Math.max(body.from - position, 0, position - body.to);
  const model = tableContext(state);
  for (let table = 0; model && table < model.tables.length; table++) {
    const source = model.tables[table];
    if (!contains(source.syntax) || !tablePresentationVisible(state, table)) continue;
    const cells = source.rows.flatMap((row, r) => row.cells.flatMap((cell, column) =>
      cell.body ? [{ row: r, column, body: cell.body }] : []));
    const cell = cells.reduce<typeof cells[number] | undefined>((best, cell) =>
      !best || distance(cell.body) < distance(best.body) ? cell : best, undefined);
    if (cell) {
      const offset = Math.max(0, Math.min(position - cell.body.from, cell.body.to - cell.body.from));
      focusMarkdownTable(view, table, cell.row, cell.column, offset, offset);
    }
    return;
  }
  const html = htmlTableContext(state);
  for (let table = 0; html && table < html.tables.length; table++) {
    const entry = html.tables[table];
    if (entry.kind !== "table" || !contains(entry.table.syntax) || !tableVisibleInContainers(state, entry.table.syntax)) continue;
    const cell = entry.content.grid.anchors.reduce<typeof entry.content.grid.anchors[number] | undefined>((best, cell) =>
      !best || distance(cell.cell.body) < distance(best.cell.body) ? cell : best, undefined);
    if (cell) {
      const offset = Math.max(0, Math.min(position - cell.cell.body.from, cell.cell.body.to - cell.cell.body.from));
      focusHtmlTable(view, table, cell.row, cell.column, offset, offset);
    }
    return;
  }
}

export const tableRootCaret = [EditorView.editorAttributes.of(view => ({
  class: tablePresentationOwnsLine(view.state, view.state.doc.lineAt(view.state.selection.main.head).from)
    ? "paraflow-table-caret-owned" : "",
})), EditorView.baseTheme({
  // At a replacement edge only the cursor can be widget-height. Never
  // transfer a non-empty range to a cell or hide its selection layer.
  "&.paraflow-table-caret-owned > .cm-scroller > .cm-cursorLayer": { visibility: "hidden" },
}), ViewPlugin.define(view => {
  let alive = true, pending = false, dragging = false;
  const schedule = () => {
    if (pending) return;
    pending = true;
    queueMicrotask(() => {
      pending = false;
      if (alive && !dragging) restoreTableCaret(view);
    });
  };
  // Let CM complete a drag before assigning a collapsed selection to a cell.
  const down = () => { dragging = true; };
  const up = () => { dragging = false; schedule(); };
  const document = view.dom.ownerDocument;
  view.contentDOM.addEventListener("focus", schedule);
  view.dom.addEventListener("pointerdown", down, true);
  document.addEventListener("pointerup", up, true);
  document.addEventListener("pointercancel", up, true);
  schedule();
  return {
    update() { schedule(); },
    destroy() {
      alive = false;
      view.contentDOM.removeEventListener("focus", schedule);
      view.dom.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointercancel", up, true);
    },
  };
})];
