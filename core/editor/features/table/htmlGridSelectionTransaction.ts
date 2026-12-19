import {
  EditorSelection,
  Transaction,
  type StateEffect,
} from "@codemirror/state";
import { isolateHistory } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import { htmlTableContext, htmlTableResources } from "./htmlContext";
import {
  htmlTableSelectionSync,
  setHtmlTableFocus,
  setHtmlTableGridSelection,
  type HtmlTableCellAddress,
  type HtmlTableGridSelection,
  type HtmlTableFocus,
} from "./htmlEffects";
import { htmlTableCellAt } from "./htmlGrid";
import { htmlTableFocus, htmlTableGridSelection } from "./htmlState";
import type { HtmlTableTarget } from "./htmlTransaction";
import {
  setTableFocus,
  setTableGridSelection,
  tableFocus,
  tableGridSelection,
} from "./state";
import { setTableExit, tableExit } from "./exitState";
import { tableContext } from "./context";
import { dispatchTableTransaction } from "./transaction";

function currentContent(view: EditorView, target: HtmlTableTarget) {
  if (
    view.composing ||
    view.state.doc !== target.context.source ||
    htmlTableContext(view.state) !== target.context ||
    view.state.facet(htmlTableResources) !== target.context.resources
  )
    return null;
  const entry = target.context.tables[target.table];
  return entry.kind === "table" ? entry.content : null;
}

function sameFocus(
  a: HtmlTableFocus | null,
  b: HtmlTableFocus | null,
): boolean {
  return (
    a === b ||
    (!!a &&
      !!b &&
      a.tableFrom === b.tableFrom &&
      a.row === b.row &&
      a.column === b.column &&
      a.anchor === b.anchor &&
      a.head === b.head)
  );
}

function sameRange(
  a: HtmlTableGridSelection | null,
  b: HtmlTableGridSelection | null,
): boolean {
  return (
    a === b ||
    (!!a &&
      !!b &&
      a.tableFrom === b.tableFrom &&
      a.kind === b.kind &&
      a.anchor.row === b.anchor.row &&
      a.anchor.column === b.anchor.column &&
      a.head.row === b.head.row &&
      a.head.column === b.head.column)
  );
}

function acceptsSelection(
  transaction: Transaction,
  target: HtmlTableTarget,
  selection: EditorSelection,
  effects: readonly StateEffect<unknown>[],
): boolean {
  return (
    transaction.changes.empty &&
    transaction.newDoc === transaction.startState.doc &&
    transaction.newSelection.eq(selection, true) &&
    htmlTableContext(transaction.state) === target.context &&
    tableContext(transaction.state) === tableContext(transaction.startState) &&
    transaction.state.facet(htmlTableResources) === target.context.resources &&
    transaction.annotation(Transaction.userEvent) === "select" &&
    transaction.annotation(Transaction.addToHistory) === false &&
    transaction.annotation(isolateHistory) === undefined &&
    effects.every((effect) => transaction.effects.includes(effect))
  );
}

export function selectHtmlTableRange(
  view: EditorView,
  target: HtmlTableTarget,
  kind: HtmlTableGridSelection["kind"],
  anchor: HtmlTableCellAddress,
  head: HtmlTableCellAddress,
): boolean {
  const content = currentContent(view, target);
  if (!content) return false;
  const cell = htmlTableCellAt(content.grid, anchor.row, anchor.column);
  htmlTableCellAt(content.grid, head.row, head.column);
  const tableFrom = content.grid.table.syntax.from;
  const focus = {
    tableFrom,
    row: cell.row,
    column: cell.column,
    anchor: 0,
    head: 0,
  };
  const range = { tableFrom, kind, anchor, head };
  const selection = EditorSelection.single(cell.cell.body.from);
  const effects = [
    setTableFocus.of(null),
    setTableGridSelection.of(null),
    setTableExit.of(null),
    setHtmlTableFocus.of(focus),
    setHtmlTableGridSelection.of(range),
  ];
  const transaction = view.state.update({
    effects,
    selection,
    annotations: [
      htmlTableSelectionSync.of(true),
      Transaction.userEvent.of("select"),
      Transaction.addToHistory.of(false),
    ],
  });
  if (
    !acceptsSelection(transaction, target, selection, effects) ||
    transaction.annotation(htmlTableSelectionSync) !== true ||
    !sameFocus(htmlTableFocus(transaction.state), focus) ||
    !sameRange(htmlTableGridSelection(transaction.state), range) ||
    tableFocus(transaction.state) !== null ||
    tableGridSelection(transaction.state) !== null ||
    tableExit(transaction.state) !== null
  )
    return false;
  return dispatchTableTransaction(view, transaction);
}

export function clearHtmlTableRange(
  view: EditorView,
  target: HtmlTableTarget,
): boolean {
  const content = currentContent(view, target);
  if (
    !content ||
    htmlTableGridSelection(view.state)?.tableFrom !==
      content.grid.table.syntax.from
  )
    return false;
  const before = view.state;
  const effects = [setHtmlTableGridSelection.of(null)];
  const transaction = before.update({
    effects,
    annotations: [
      Transaction.userEvent.of("select"),
      Transaction.addToHistory.of(false),
    ],
  });
  const beforeExit = tableExit(before),
    afterExit = tableExit(transaction.state);
  if (
    !acceptsSelection(transaction, target, before.selection, effects) ||
    htmlTableGridSelection(transaction.state) !== null ||
    !sameFocus(htmlTableFocus(transaction.state), htmlTableFocus(before)) ||
    !sameFocus(tableFocus(transaction.state), tableFocus(before)) ||
    !sameRange(
      tableGridSelection(transaction.state),
      tableGridSelection(before),
    ) ||
    beforeExit?.tableFrom !== afterExit?.tableFrom ||
    beforeExit?.direction !== afterExit?.direction
  )
    return false;
  // Clearing a range preserves the root selection, even when it differs from cell focus.
  view.dispatch(transaction);
  return true;
}
