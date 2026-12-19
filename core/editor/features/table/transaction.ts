import { isolateHistory, redo, undo } from "@codemirror/commands";
import {
  Annotation,
  EditorState,
  EditorSelection,
  Prec,
  Text,
  Transaction,
  type ChangeSet,
  type Extension,
  type StateEffect,
} from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import type { MarkdownTableModel } from "./sourceModel";
import type { TableSourceChange } from "./operations";
import {
  setTableFocus,
  tableFocusSelection,
  tableSelectionSync,
  setTableGridSelection,
  tableGridSelection,
  tableGridBounds,
  type TableGridSelection,
  type TableCellAddress,
  type TableFocus,
  tableFocus,
} from "./state";
import { planTableCellSource } from "./cellOperations";
import { tableContext } from "./context";
import { setTableExit, tableExit } from "./exitState";
import { planTableClearRange } from "./rangeOperations";
import { planTablePasteRange } from "./paste";
import { syntaxTree } from "@codemirror/language";
import { planTableAction, type TableAction } from "./actions";
import { moveTableAddress } from "./trackShortcut";
import { planTableCreation } from "./creation";
import { htmlTableSelectionSync } from "./htmlEffects";
import { htmlTableContext } from "./htmlContext";
import {
  htmlTableFocus,
  htmlTableFocusSelection,
  htmlTableGridSelection,
} from "./htmlState";
import {
  explicitHistorySelection,
  historySelectionExtension,
} from "../../interaction/historySelection";
export interface TableTarget {
  readonly model: MarkdownTableModel;
  readonly table: number;
}

export function runTableCreation(
  view: EditorView,
  columns = 2,
  bodyRows = 2,
): boolean {
  if (view.state.readOnly || view.composing) return false;
  const before = view.state;
  const plan = planTableCreation(
    before.doc,
    syntaxTree(before),
    before.selection.main.head,
    columns,
    bodyRows,
  );
  if (!plan) return false;
  const changes = before.changes({
    ...plan.change,
    insert: Text.of(plan.change.insert.split("\n")),
  });
  const effect = setTableFocus.of({
    tableFrom: plan.tableFrom,
    row: 0,
    column: 0,
    anchor: 0,
    head: 0,
  });
  const transaction = before.update({
    changes,
    effects: effect,
    annotations: [
      Transaction.userEvent.of("input.table.create"),
      isolateHistory.of("full"),
    ],
  });
  if (
    !transaction.newDoc.eq(changes.apply(before.doc)) ||
    !transaction.effects.includes(effect)
  )
    return false;
  return dispatchTableTransaction(view, transaction);
}

export function runTableAction(
  view: EditorView,
  target: TableTarget,
  action: TableAction,
): boolean {
  if (view.state.readOnly || !currentTarget(view, target)) return false;
  const tableFrom = target.model.tables[target.table].syntax.from;
  let focus = tableFocus(view.state);
  if (focus?.tableFrom !== tableFrom) {
    if (action.kind !== "reorder") return false;
    focus = {
      tableFrom,
      row: action.axis === "row" ? action.first : 0,
      column: action.axis === "column" ? action.first : 0,
      anchor: 0,
      head: 0,
    };
  }
  const plan = planTableAction(
    target.model,
    syntaxTree(view.state),
    target.table,
    focus,
    tableGridBounds(view.state),
    action,
  );
  if (!plan) return false;
  const range = tableGridSelection(view.state);
  const movedRange =
    action.kind === "move" && action.followSelection && range
      ? {
          ...range,
          anchor: moveTableAddress(range.anchor, action),
          head: moveTableAddress(range.head, action),
        }
      : null;
  return dispatchTableChanges(
    view,
    target,
    plan.changes,
    plan.focus,
    action.kind === "reorder" ||
      (action.kind === "move" && action.followSelection)
      ? "input.table.structure.reorder"
      : "input.table.structure",
    movedRange,
  );
}

function currentTarget(view: EditorView, target: TableTarget): boolean {
  return (
    view.state.doc === target.model.source &&
    tableContext(view.state) === target.model &&
    target.model.tables[target.table].editable
  );
}

export function sameTableChanges(
  actual: ChangeSet,
  expected: ChangeSet,
): boolean {
  if (
    actual.length !== expected.length ||
    actual.newLength !== expected.newLength
  )
    return false;
  const changes: { from: number; to: number; insert: Text }[] = [];
  expected.iterChanges((from, to, _fromB, _toB, insert) =>
    changes.push({ from, to, insert }),
  );
  let index = 0,
    equal = true;
  actual.iterChanges((from, to, _fromB, _toB, insert) => {
    const wanted = changes[index++];
    if (
      !wanted ||
      wanted.from !== from ||
      wanted.to !== to ||
      !wanted.insert.eq(insert)
    )
      equal = false;
  });
  return equal && index === changes.length;
}

function sameFocus(a: TableFocus | null, b: TableFocus | null): boolean {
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
  a: TableGridSelection | null,
  b: TableGridSelection | null,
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
function sameLogicalState(a: EditorState, b: EditorState): boolean {
  const beforeExit = tableExit(a),
    afterExit = tableExit(b);
  return (
    beforeExit?.tableFrom === afterExit?.tableFrom &&
    beforeExit?.direction === afterExit?.direction &&
    sameFocus(tableFocus(a), tableFocus(b)) &&
    sameRange(tableGridSelection(a), tableGridSelection(b)) &&
    sameFocus(htmlTableFocus(a), htmlTableFocus(b)) &&
    sameRange(htmlTableGridSelection(a), htmlTableGridSelection(b))
  );
}

export function dispatchTableTransaction(
  view: EditorView,
  transaction: Transaction,
): boolean {
  // Explicit owner selections restore positions that native history otherwise
  // derives from the old source range. This sync must not split typing groups.
  const selection =
    explicitHistorySelection(transaction) ??
    htmlTableFocusSelection(transaction.state) ??
    tableFocusSelection(transaction.state);
  if (selection && !selection.eq(transaction.newSelection, true)) {
    const userEvent = transaction.annotation(Transaction.userEvent);
    const sync = transaction.state.update({
      selection,
      userEvent:
        userEvent === "undo" || userEvent === "redo" ? userEvent : undefined,
      annotations: [
        tableSelectionSync.of(true),
        htmlTableSelectionSync.of(true),
        Transaction.addToHistory.of(false),
      ],
    });
    if (
      !sync.changes.empty ||
      !sync.newSelection.eq(selection, true) ||
      sync.annotation(tableSelectionSync) !== true ||
      sync.annotation(htmlTableSelectionSync) !== true ||
      sync.annotation(Transaction.addToHistory) !== false ||
      sync.annotation(isolateHistory) !== undefined ||
      htmlTableContext(sync.state) !== htmlTableContext(transaction.state) ||
      !sameLogicalState(sync.state, transaction.state)
    )
      return false;
    view.dispatch([transaction, sync]);
  } else view.dispatch(transaction);
  return true;
}

export function runTableHistory(view: EditorView, forward: boolean): boolean {
  let accepted = false;
  (forward ? redo : undo)({
    state: view.state,
    dispatch(transaction) {
      // CM history bypasses filters. The early admission filter can reuse this
      // transaction, including its history metadata and lazily computed state.
      const preflight = view.state.update({
        changes: transaction.changes,
        selection: transaction.selection,
        effects: transaction.effects,
        annotations: historyAdmission.of(transaction),
        userEvent: forward ? "redo" : "undo",
      });
      if (
        !preflight.newDoc.eq(transaction.newDoc) ||
        !sameTableChanges(preflight.changes, transaction.changes) ||
        !preflight.newSelection.eq(transaction.newSelection, true) ||
        !sameLogicalState(preflight.state, transaction.state) ||
        transaction.effects.some(
          (effect) => !preflight.effects.includes(effect),
        )
      )
        return;
      accepted = dispatchTableTransaction(view, transaction);
    },
  });
  return accepted;
}

const historyAdmission = Annotation.define<Transaction>();
function reuseHistoryAdmission(transaction: Transaction): Transaction {
  const original = transaction.annotation(historyAdmission);
  return original &&
    transaction.changes === original.changes &&
    transaction.selection === original.selection &&
    transaction.effects.length === original.effects.length &&
    transaction.effects.every((effect, i) => effect === original.effects[i]) &&
    transaction.annotation(tableSelectionSync) ===
      original.annotation(tableSelectionSync) &&
    transaction.annotation(htmlTableSelectionSync) ===
      original.annotation(htmlTableSelectionSync)
    ? original
    : transaction;
}

let tableHistoryExtension: Extension | undefined;
export function createTableHistoryExtension(): Extension {
  const handle = (view: EditorView, forward: boolean) => {
    runTableHistory(view, forward);
    return true;
  };
  return (tableHistoryExtension ??= Prec.highest([
    historySelectionExtension,
    // Transaction filters run in reverse precedence, after change filters.
    Prec.lowest(EditorState.transactionFilter.of(reuseHistoryAdmission)),
    keymap.of([
      {
        key: "Mod-z",
        run: (view) => handle(view, false),
        preventDefault: true,
      },
      {
        key: "Mod-y",
        mac: "Mod-Shift-z",
        run: (view) => handle(view, true),
        preventDefault: true,
      },
      {
        key: "Mod-Shift-z",
        run: (view) => handle(view, true),
        preventDefault: true,
      },
    ]),
    EditorView.domEventHandlers({
      beforeinput(rawEvent, view) {
        const event = rawEvent as InputEvent;
        if (
          event.inputType !== "historyUndo" &&
          event.inputType !== "historyRedo"
        )
          return false;
        event.preventDefault();
        runTableHistory(view, event.inputType === "historyRedo");
        return true;
      },
    }),
  ]));
}

export function selectTableCell(
  view: EditorView,
  target: TableTarget,
  row: number,
  column: number,
  anchor: number,
  head: number,
): boolean {
  if (!currentTarget(view, target)) return false;
  const effect = setTableFocus.of({
    tableFrom: target.model.tables[target.table].syntax.from,
    row,
    column,
    anchor,
    head,
  });
  const effects = [effect, setTableExit.of(null)];
  const transaction = view.state.update({ effects });
  if (effects.some((effect) => !transaction.effects.includes(effect)))
    return false;
  return dispatchTableTransaction(view, transaction);
}

export function selectTableRange(
  view: EditorView,
  target: TableTarget,
  kind: TableGridSelection["kind"],
  anchor: TableCellAddress,
  head: TableCellAddress,
): boolean {
  if (!currentTarget(view, target)) return false;
  const tableFrom = target.model.tables[target.table].syntax.from;
  const effects = [
    setTableFocus.of({ tableFrom, ...anchor, anchor: 0, head: 0 }),
    setTableExit.of(null),
    setTableGridSelection.of({ tableFrom, kind, anchor, head }),
  ];
  const row = target.model.tables[target.table].rows[anchor.row];
  const selection = EditorSelection.single(
    row.cells[anchor.column].body?.from ?? row.syntax.to,
  );
  const transaction = view.state.update({
    effects,
    selection,
    annotations: tableSelectionSync.of(true),
  });
  if (
    effects.some((effect) => !transaction.effects.includes(effect)) ||
    !transaction.newSelection.eq(selection)
  )
    return false;
  view.dispatch(transaction);
  return true;
}

export function runTableCellSource(
  view: EditorView,
  target: TableTarget,
  row: number,
  column: number,
  source: string,
  anchor: number,
  head: number,
): boolean {
  if (view.state.readOnly || !currentTarget(view, target)) return false;
  const changes = planTableCellSource(
    target.model,
    target.table,
    row,
    column,
    source,
  );
  return (
    changes !== null &&
    dispatchTableChanges(
      view,
      target,
      changes,
      { row, column, anchor, head },
      "input.type",
    )
  );
}

export function runTableRangeClear(
  view: EditorView,
  target: TableTarget,
  userEvent = "delete.selection",
): boolean {
  if (view.state.readOnly || !currentTarget(view, target)) return false;
  const selection = tableGridSelection(view.state);
  if (selection?.tableFrom !== target.model.tables[target.table].syntax.from)
    return false;
  const changes = planTableClearRange(
    target.model,
    target.table,
    tableGridBounds(view.state)!,
  )!;
  if (!changes.length) return true;
  return dispatchTableChanges(
    view,
    target,
    changes,
    { ...selection.anchor, anchor: 0, head: 0 },
    userEvent,
  );
}

export function runTableRangePaste(
  view: EditorView,
  target: TableTarget,
  matrix: readonly (readonly string[])[],
): boolean {
  if (view.state.readOnly || !currentTarget(view, target)) return false;
  if (
    tableGridSelection(view.state)?.tableFrom !==
    target.model.tables[target.table].syntax.from
  )
    return false;
  const bounds = tableGridBounds(view.state)!;
  const changes = planTablePasteRange(
    target.model,
    syntaxTree(view.state),
    target.table,
    bounds,
    matrix,
  )!;
  if (!changes.length) return true;
  return dispatchTableChanges(
    view,
    target,
    changes,
    { row: bounds.top, column: bounds.left, anchor: 0, head: 0 },
    "input.paste",
  );
}

export function dispatchTableChanges(
  view: EditorView,
  target: TableTarget,
  changes: readonly TableSourceChange[],
  focus: Omit<TableFocus, "tableFrom"> | null,
  userEvent = "input",
  range: TableGridSelection | null = null,
): boolean {
  if (view.state.readOnly || !currentTarget(view, target)) return false;
  const before = view.state;
  const expected = before.changes(
    changes.map((change) => ({
      ...change,
      insert: Text.of(change.insert.split("\n")),
    })),
  );
  const tableFrom = expected.mapPos(
    target.model.tables[target.table].syntax.from,
    -1,
  );
  const effects: StateEffect<unknown>[] = [
    setTableFocus.of(focus && { ...focus, tableFrom }),
  ];
  if (range) effects.push(setTableGridSelection.of({ ...range, tableFrom }));
  const transaction = before.update({
    changes: expected,
    // Explicit scrolling uses the cell geometry rather than CM's implicit
    // anchor compensation for the resized block widget.
    effects: [
      ...effects,
      ...(focus && userEvent.startsWith("input.table")
        ? [EditorView.scrollIntoView(tableFrom)]
        : []),
    ],
    annotations: [
      Transaction.userEvent.of(userEvent),
      ...(userEvent === "input.type" ||
      userEvent === "delete.backward" ||
      userEvent === "delete.forward"
        ? []
        : [isolateHistory.of("full")]),
    ],
  });
  // A root filter may reject the write or its associated focus together.
  if (
    !transaction.newDoc.eq(expected.apply(before.doc)) ||
    effects.some((effect) => !transaction.effects.includes(effect))
  )
    return false;
  return dispatchTableTransaction(view, transaction);
}
