import { invertedEffects } from "@codemirror/commands";
import {
  Annotation,
  EditorSelection,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
} from "@codemirror/state";
import { tableContext, tableContextState } from "./context";
import { setTableExit, tableExitCommon } from "./exitState";
import { setHtmlTableFocus, setHtmlTableGridSelection } from "./htmlEffects";
export interface TableFocus {
  readonly tableFrom: number;
  readonly row: number;
  readonly column: number;
  readonly anchor: number;
  readonly head: number;
}

export const setTableFocus = StateEffect.define<TableFocus | null>({
  map: (focus, changes) =>
    focus && {
      ...focus,
      tableFrom: changes.mapPos(focus.tableFrom, 1),
    },
});
export const tableSelectionSync = Annotation.define<boolean>();

export interface TableCellAddress {
  readonly row: number;
  readonly column: number;
}
export interface TableGridSelection {
  readonly tableFrom: number;
  readonly kind: "cells" | "rows" | "columns";
  readonly anchor: TableCellAddress;
  readonly head: TableCellAddress;
}
export const setTableGridSelection =
  StateEffect.define<TableGridSelection | null>({
    map: (selection, changes) =>
      selection && {
        ...selection,
        tableFrom: changes.mapPos(selection.tableFrom, 1),
      },
  });

const gridSelectionState = StateField.define<TableGridSelection | null>({
  create: () => null,
  update(value, transaction) {
    let next =
      transaction.docChanged ||
      transaction.reconfigured ||
      (transaction.selection && !transaction.annotation(tableSelectionSync)) ||
      tableContext(transaction.startState) !== tableContext(transaction.state)
        ? null
        : value;
    for (const effect of transaction.effects) {
      if (effect.is(setTableExit) && effect.value) next = null;
      if (
        (effect.is(setHtmlTableFocus) ||
          effect.is(setHtmlTableGridSelection)) &&
        effect.value
      )
        next = null;
      if (effect.is(setTableFocus)) next = null;
      if (effect.is(setTableGridSelection)) next = effect.value;
    }
    return next;
  },
});

export function tableGridSelection(
  state: EditorState,
): TableGridSelection | null {
  return state.field(gridSelectionState, false) ?? null;
}

export function tableGridBounds(state: EditorState): {
  top: number;
  bottom: number;
  left: number;
  right: number;
} | null {
  const selection = tableGridSelection(state);
  if (!selection) return null;
  const table = tableContext(state)!.tables.find(
    (table) => table.syntax.from === selection.tableFrom,
  )!;
  const { kind, anchor, head } = selection;
  return {
    top: kind === "columns" ? 0 : Math.min(anchor.row, head.row),
    bottom:
      kind === "columns"
        ? table.rows.length - 1
        : Math.max(anchor.row, head.row),
    left: kind === "rows" ? 0 : Math.min(anchor.column, head.column),
    right:
      kind === "rows"
        ? table.alignments.length - 1
        : Math.max(anchor.column, head.column),
  };
}

function normalizeFocus(
  state: EditorState,
  focus: TableFocus | null,
): TableFocus | null {
  if (!focus) return null;
  const target = tableContext(state)?.tables.find(
    (table) => table.syntax.from === focus.tableFrom,
  );
  const cell = target?.rows[focus.row]?.cells[focus.column];
  if (!target?.editable || !cell) return null;
  const length = cell.body ? cell.body.to - cell.body.from : 0;
  return {
    ...focus,
    anchor: Math.min(length, Math.max(0, focus.anchor)),
    head: Math.min(length, Math.max(0, focus.head)),
  };
}

const focusState = StateField.define<TableFocus | null>({
  create: () => null,
  update(value, transaction) {
    let next =
      transaction.docChanged ||
      (transaction.selection && !transaction.annotation(tableSelectionSync))
        ? null
        : tableContext(transaction.startState) !==
            tableContext(transaction.state)
          ? normalizeFocus(transaction.state, value)
          : value;
    for (const effect of transaction.effects) {
      if (effect.is(setTableExit) && effect.value) next = null;
      if (
        (effect.is(setHtmlTableFocus) ||
          effect.is(setHtmlTableGridSelection)) &&
        effect.value
      )
        next = null;
      if (effect.is(setTableFocus))
        next = normalizeFocus(transaction.state, effect.value);
    }
    return next;
  },
});

export function tableFocus(state: EditorState): TableFocus | null {
  return state.field(focusState, false) ?? null;
}

export function tableFocusSelection(
  state: EditorState,
): EditorSelection | null {
  const focus = tableFocus(state);
  if (!focus) return null;
  const target = tableContext(state)!.tables.find(
    (table) => table.syntax.from === focus.tableFrom,
  )!;
  const row = target.rows[focus.row];
  const from = row.cells[focus.column].body?.from ?? row.syntax.to;
  return EditorSelection.single(from + focus.anchor, from + focus.head);
}

let common: Extension | undefined;
export function createTableCommonExtension(): Extension {
  return (common ??= [
    tableContextState,
    focusState,
    gridSelectionState,
    tableExitCommon,
    invertedEffects.of((transaction) =>
      transaction.docChanged
        ? [
            setTableFocus.of(tableFocus(transaction.startState)),
            ...(transaction.isUserEvent("input.table.structure.reorder") ||
            transaction.effects.some(
              (effect) =>
                effect.is(setTableGridSelection) ||
                ((effect.is(setHtmlTableFocus) ||
                  effect.is(setHtmlTableGridSelection)) &&
                  effect.value),
            )
              ? [
                  setTableGridSelection.of(
                    tableGridSelection(transaction.startState),
                  ),
                ]
              : []),
          ]
        : [],
    ),
  ]);
}
