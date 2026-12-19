import { Annotation, StateEffect } from "@codemirror/state";

export interface HtmlTableFocus {
  readonly tableFrom: number;
  readonly row: number;
  readonly column: number;
  readonly anchor: number;
  readonly head: number;
}
export interface HtmlTableCellAddress {
  readonly row: number;
  readonly column: number;
}
export interface HtmlTableGridSelection {
  readonly tableFrom: number;
  readonly kind: "cells" | "rows" | "columns";
  readonly anchor: HtmlTableCellAddress;
  readonly head: HtmlTableCellAddress;
}
export const setHtmlTableFocus = StateEffect.define<HtmlTableFocus | null>({
  map: (value, changes) =>
    value && { ...value, tableFrom: changes.mapPos(value.tableFrom, 1) },
});
export const setHtmlTableGridSelection =
  StateEffect.define<HtmlTableGridSelection | null>({
    map: (value, changes) =>
      value && { ...value, tableFrom: changes.mapPos(value.tableFrom, 1) },
  });
export const htmlTableSelectionSync = Annotation.define<boolean>();
