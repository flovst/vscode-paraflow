import { invertedEffects } from "@codemirror/commands";
import {
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
} from "@codemirror/state";
import { resolveTableBlock } from "./blockOwner";
import { htmlTableContext } from "./htmlContext";
import { setTableFocus, setTableGridSelection } from "./state";
import { setHtmlTableFocus, setHtmlTableGridSelection } from "./htmlEffects";

export interface TableExit {
  readonly tableFrom: number;
  readonly direction: -1 | 1;
}
export const setTableExit = StateEffect.define<TableExit | null>({
  map: (value, changes) =>
    value && { ...value, tableFrom: changes.mapPos(value.tableFrom, 1) },
});
export const tableExitState = StateField.define<TableExit | null>({
  create: () => null,
  update(value, tr) {
    let next = tr.docChanged || tr.selection ? null : value;
    for (const effect of tr.effects)
      if (effect.is(setTableExit)) next = effect.value;
    if (
      !next ||
      tr.effects.some(
        (effect) =>
          (effect.is(setTableFocus) ||
            effect.is(setTableGridSelection) ||
            effect.is(setHtmlTableFocus) ||
            effect.is(setHtmlTableGridSelection)) &&
          effect.value,
      )
    )
      return null;
    const owner = resolveTableBlock(tr.state, next.tableFrom);
    if (
      !owner ||
      (owner.kind === "html" &&
        htmlTableContext(tr.startState)?.resources !==
          htmlTableContext(tr.state)?.resources)
    )
      return null;
    return next;
  },
});
export function tableExit(state: EditorState): TableExit | null {
  return state.field(tableExitState, false) ?? null;
}

export const tableExitCommon: Extension = [
  tableExitState,
  invertedEffects.of((transaction) =>
    transaction.docChanged
      ? [setTableExit.of(tableExit(transaction.startState))]
      : [],
  ),
];
