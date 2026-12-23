import { EditorSelection, type EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { tableContext } from "./context";
import { htmlTableContext } from "./htmlContext";
import { tableFocus, type TableFocus } from "./state";
import { htmlTableFocus } from "./htmlState";
import { restoreMarkdownTableFocus } from "./presentation";
import { restoreHtmlTableFocus } from "./htmlPresentation";
import { createTableCellProjection } from "./cellProjection";
import {
  buildHtmlCellEditingModel,
  htmlCellSourcePosition,
  htmlCellTextPosition,
} from "./htmlCellEditing";

// Transfer just the focused cell through visible text. Offsets inside Markdown
// delimiters, entities and HTML tags are not interchangeable.
export function conversionSelection(
  view: EditorView,
  after: EditorState,
  previous: TableFocus,
  toHtml: boolean,
  addedHeader: boolean,
) {
  const markdown = toHtml ? view.state : after;
  const html = toHtml ? after : view.state;
  const { tableFrom, column } = previous;
  const row = previous.row + Number(addedHeader);
  const model = tableContext(markdown);
  const table = model?.tables.findIndex(t => t.syntax.from === tableFrom) ?? -1;
  const target = model?.tables[table]?.rows[row];
  const entry = htmlTableContext(html)?.tables.find(t => t.table.syntax.from === tableFrom);
  if (!target?.cells[column] || entry?.kind !== "table") return null;
  const body = target.cells[column].body;
  const mdFrom = body?.from ?? target.syntax.to;
  const cell = buildHtmlCellEditingModel(entry.content, previous.row, column);
  const htmlFrom = cell.cell.body.from;
  const from = toHtml ? htmlFrom : mdFrom;
  const selection = (anchor: number, head: number) => ({
    focus: { tableFrom, row, column, anchor, head },
    selection: EditorSelection.single(from + anchor, from + head),
  });
  if (!body || !cell.text) return selection(0, 0);
  if (cell.text === markdown.doc.sliceString(mdFrom, body.to) &&
      cell.text === html.doc.sliceString(htmlFrom, cell.cell.body.to))
    return selection(previous.anchor, previous.head);

  const document = view.dom.ownerDocument!;
  const projection = createTableCellProjection(document, markdown, table, row, column);
  function map(offset: number) {
    if (toHtml) {
      const { node, offset: end } = projection.domPosition(mdFrom + offset, 1);
      const range = document.createRange();
      range.selectNodeContents(projection.dom);
      range.setEnd(node, end);
      const index = Math.min(range.toString().length, cell.text.length);
      return htmlCellSourcePosition(cell, index, index ? -1 : 1) - htmlFrom;
    }
    let index = htmlCellTextPosition(cell, htmlFrom + offset, 1);
    const walker = document.createTreeWalker(projection.dom, 4 /* SHOW_TEXT */);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const length = node.textContent!.length;
      if (index <= length)
        return (projection.sourcePosition(node, index, index ? -1 : 1) ?? mdFrom) - mdFrom;
      index -= length;
    }
    return body!.to - mdFrom;
  }
  try {
    return selection(map(previous.anchor), map(previous.head));
  } finally {
    projection.destroy();
  }
}

export function restoreConvertedTableFocus(view: EditorView, onError: (error: unknown) => void) {
  const { doc } = view.state;
  const focus = htmlTableFocus(view.state) ?? tableFocus(view.state);
  const document = view.dom.ownerDocument!;
  const active = document.activeElement;
  queueMicrotask(() => {
    if (!view.dom.isConnected || view.state.doc !== doc ||
        (htmlTableFocus(view.state) ?? tableFocus(view.state)) !== focus ||
        (document.activeElement !== active && document.activeElement !== document.body)) return;
    try {
      if (!restoreHtmlTableFocus(view)) restoreMarkdownTableFocus(view);
    } catch (error) {
      onError(error);
    }
  });
}
