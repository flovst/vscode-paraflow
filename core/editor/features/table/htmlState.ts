import { invertedEffects } from "@codemirror/commands";
import {
  EditorSelection,
  StateField,
  type EditorState,
  type Extension,
} from "@codemirror/state";
import type { ResourceContext } from "../../../preview/resourceResolver";
import {
  htmlTableContext,
  htmlTableContextState,
  htmlTableResources,
} from "./htmlContext";
import {
  setHtmlTableFocus,
  setHtmlTableGridSelection,
  htmlTableSelectionSync,
  type HtmlTableFocus,
  type HtmlTableGridSelection,
  type HtmlTableCellAddress,
} from "./htmlEffects";
import {
  closeHtmlTableSelection,
  htmlTableCellAt,
  type HtmlTableGrid,
  type HtmlTableRectangle,
} from "./htmlGrid";
import { setTableFocus, setTableGridSelection } from "./state";
import { setTableExit, tableExitCommon } from "./exitState";

function gridAt(state: EditorState, tableFrom: number): HtmlTableGrid | null {
  const entry = htmlTableContext(state)?.tables.find(
    (entry) => entry.table.syntax.from === tableFrom,
  );
  return entry?.kind === "table" ? entry.content.grid : null;
}
function hasAddress(
  grid: HtmlTableGrid,
  address: HtmlTableCellAddress,
): boolean {
  return (
    address.row >= 0 &&
    address.column >= 0 &&
    address.row < grid.rows &&
    address.column < grid.columns
  );
}
function normalizeFocus(
  state: EditorState,
  focus: HtmlTableFocus | null,
): HtmlTableFocus | null {
  if (!focus) return null;
  const grid = gridAt(state, focus.tableFrom);
  if (!grid || !hasAddress(grid, focus)) return null;
  const { row, column, cell } = htmlTableCellAt(grid, focus.row, focus.column);
  const length = cell.body.to - cell.body.from;
  return {
    ...focus,
    row,
    column,
    anchor: Math.max(0, Math.min(length, focus.anchor)),
    head: Math.max(0, Math.min(length, focus.head)),
  };
}
function normalizeRange(
  state: EditorState,
  selection: HtmlTableGridSelection | null,
): HtmlTableGridSelection | null {
  if (!selection) return null;
  const grid = gridAt(state, selection.tableFrom);
  return grid &&
    hasAddress(grid, selection.anchor) &&
    hasAddress(grid, selection.head)
    ? selection
    : null;
}
const focusState = StateField.define<HtmlTableFocus | null>({
  create: () => null,
  update(value, transaction) {
    const before = htmlTableContext(transaction.startState),
      after = htmlTableContext(transaction.state);
    let next =
      transaction.docChanged ||
      before?.resources !== after?.resources ||
      (transaction.selection && !transaction.annotation(htmlTableSelectionSync))
        ? null
        : before !== after
          ? normalizeFocus(transaction.state, value)
          : value;
    for (const effect of transaction.effects) {
      if (effect.is(setTableExit) && effect.value) next = null;
      if (
        (effect.is(setTableFocus) || effect.is(setTableGridSelection)) &&
        effect.value
      )
        next = null;
      if (effect.is(setHtmlTableFocus))
        next = normalizeFocus(transaction.state, effect.value);
    }
    return next;
  },
});
const gridSelectionState = StateField.define<HtmlTableGridSelection | null>({
  create: () => null,
  update(value, transaction) {
    const before = htmlTableContext(transaction.startState),
      after = htmlTableContext(transaction.state);
    let next =
      transaction.docChanged ||
      before?.resources !== after?.resources ||
      (transaction.selection && !transaction.annotation(htmlTableSelectionSync))
        ? null
        : before !== after
          ? normalizeRange(transaction.state, value)
          : value;
    for (const effect of transaction.effects) {
      if (effect.is(setTableExit) && effect.value) next = null;
      if (
        effect.is(setHtmlTableFocus) ||
        ((effect.is(setTableFocus) || effect.is(setTableGridSelection)) &&
          effect.value)
      )
        next = null;
      if (effect.is(setHtmlTableGridSelection))
        next = normalizeRange(transaction.state, effect.value);
    }
    return next;
  },
});
export function htmlTableFocus(state: EditorState): HtmlTableFocus | null {
  return state.field(focusState, false) ?? null;
}
export function htmlTableGridSelection(
  state: EditorState,
): HtmlTableGridSelection | null {
  return state.field(gridSelectionState, false) ?? null;
}
export function htmlTableGridBounds(
  state: EditorState,
): HtmlTableRectangle | null {
  const selection = htmlTableGridSelection(state);
  if (!selection) return null;
  const grid = gridAt(state, selection.tableFrom)!;
  const { kind, anchor, head } = selection;
  return closeHtmlTableSelection(grid, {
    top: kind === "columns" ? 0 : Math.min(anchor.row, head.row),
    bottom: kind === "columns" ? grid.rows - 1 : Math.max(anchor.row, head.row),
    left: kind === "rows" ? 0 : Math.min(anchor.column, head.column),
    right:
      kind === "rows" ? grid.columns - 1 : Math.max(anchor.column, head.column),
  });
}
export function htmlTableFocusSelection(
  state: EditorState,
): EditorSelection | null {
  const focus = htmlTableFocus(state);
  if (!focus) return null;
  const cell = htmlTableCellAt(
    gridAt(state, focus.tableFrom)!,
    focus.row,
    focus.column,
  ).cell;
  return EditorSelection.single(
    cell.body.from + focus.anchor,
    cell.body.from + focus.head,
  );
}
const common: Extension = [
  htmlTableContextState,
  tableExitCommon,
  focusState,
  gridSelectionState,
  invertedEffects.of((transaction) =>
    transaction.docChanged
      ? [
          setHtmlTableFocus.of(htmlTableFocus(transaction.startState)),
          setHtmlTableGridSelection.of(
            htmlTableGridSelection(transaction.startState),
          ),
        ]
      : [],
  ),
];
export function createHtmlTableCommonExtension(
  resources?: ResourceContext,
): Extension {
  return [common, resources ? htmlTableResources.of(resources) : []];
}
