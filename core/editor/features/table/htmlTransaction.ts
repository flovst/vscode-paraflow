import {
  EditorSelection,
  Text,
  Transaction,
  type EditorState,
} from "@codemirror/state";
import { isolateHistory } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import { htmlTableContext, type HtmlTableContext } from "./htmlContext";
import {
  setHtmlTableFocus,
  setHtmlTableGridSelection,
  type HtmlTableFocus,
  type HtmlTableGridSelection,
} from "./htmlEffects";
import { prefixHtmlTableReplacement, type HtmlTableCell } from "./htmlSource";
import {
  planHtmlTableMerge,
  planHtmlTableUnmerge,
  type HtmlTableMergePlan,
} from "./htmlMerge";
import {
  planHtmlTableResize,
  planHtmlTableTrack,
  type HtmlTableTrackAction,
  type HtmlTableTrackResult,
} from "./htmlTracks";
import {
  planHtmlTableReorder,
  type HtmlTableReorderAction,
  type HtmlTableReorderPlan,
} from "./htmlReorder";
import {
  htmlTableFocus,
  htmlTableFocusSelection,
  htmlTableGridBounds,
  htmlTableGridSelection,
} from "./htmlState";
import { closeHtmlTableSelection, htmlTableCellAt } from "./htmlGrid";
import {
  htmlTableCellsInColumns,
  htmlTableColumnAlignmentState,
  planHtmlTableColumnAlignment,
  planHtmlTableFormat,
  type HtmlTableColumnAlignment,
  type HtmlTableFormatAction,
  type HtmlTableFormatPlan,
} from "./htmlFormat";
import { dispatchTableTransaction, sameTableChanges } from "./transaction";
import { moveTableAddress, type TableTrackMove } from "./trackShortcut";
import {
  planHtmlTableCellInput,
  type HtmlTableCellInputPlan,
} from "./htmlCellInput";
import { tableFocus, tableGridSelection } from "./state";
import { planHtmlTableCellJoin } from "./htmlCellJoin";
import type { HtmlTableContent } from "./htmlContent";
import {
  planHtmlTableTextFormat,
  type HtmlTextFormatAction,
} from "./htmlTextFormat";
import {
  planHtmlTableCellRangeInput,
  type HtmlTableCellInputRange,
  type HtmlTableCellRangeInputPlan,
} from "./htmlCellRangeInput";

export type HtmlTableCellInputKind =
  | "type"
  | "delete-backward"
  | "delete-forward"
  | "paste"
  | "cut"
  | "composition";
export type HtmlTableCellInputResult =
  | { readonly kind: "applied" | "noop" | "unavailable" }
  | Extract<HtmlTableCellInputPlan, { kind: "rejected" }>;

export type HtmlTableCellRangeInputResult =
  | HtmlTableCellInputResult
  | Extract<HtmlTableCellRangeInputPlan, { kind: "unsupported" }>;

export function runHtmlTableCellRangeInput(
  view: EditorView,
  target: HtmlTableTarget,
  row: number,
  column: number,
  range: HtmlTableCellInputRange,
  text: string,
  kind: HtmlTableCellInputKind,
): HtmlTableCellRangeInputResult {
  const content = currentEditableContent(view, target);
  if (!content) return { kind: "unavailable" };
  const plan = planHtmlTableCellRangeInput(
    content,
    target.context.resources,
    row,
    column,
    range,
    text,
  );
  if (plan.kind === "rejected" || plan.kind === "unsupported") return plan;
  return commitCellInput(view, target, content, row, column, plan, kind);
}

export function runHtmlTableCellJoin(
  view: EditorView,
  target: HtmlTableTarget,
  row: number,
  column: number,
  seamIndex: number,
  direction: "backward" | "forward",
): HtmlTableCellInputResult {
  const content = currentEditableContent(view, target);
  if (!content) return { kind: "unavailable" };
  const plan = planHtmlTableCellJoin(
    content,
    target.context.resources,
    row,
    column,
    seamIndex,
  );
  return plan.kind === "rejected"
    ? plan
    : commitCellInput(
        view,
        target,
        content,
        row,
        column,
        plan,
        direction === "backward" ? "delete-backward" : "delete-forward",
      );
}

export function selectHtmlTableCell(
  view: EditorView,
  target: HtmlTableTarget,
  row: number,
  column: number,
  anchor: number,
  head: number,
): boolean {
  if (view.composing) return false;
  const content = currentContent(view, target);
  if (!content) return false;
  const cell = htmlTableCellAt(content.grid, row, column);
  for (const offset of [anchor, head])
    planHtmlTableCellInput(
      content,
      target.context.resources,
      row,
      column,
      cell.cell.body.from + offset,
      cell.cell.body.from + offset,
      "",
    );
  const before = view.state;
  const focus: HtmlTableFocus = {
    tableFrom: content.grid.table.syntax.from,
    row: cell.row,
    column: cell.column,
    anchor,
    head,
  };
  const selection = EditorSelection.single(
    cell.cell.body.from + anchor,
    cell.cell.body.from + head,
  );
  const matchesFocus = (state: typeof before) => {
    const actual = htmlTableFocus(state);
    return (
      actual?.tableFrom === focus.tableFrom &&
      actual.row === focus.row &&
      actual.column === focus.column &&
      actual.anchor === anchor &&
      actual.head === head &&
      htmlTableGridSelection(state) === null &&
      tableFocus(state) === null &&
      tableGridSelection(state) === null
    );
  };
  if (matchesFocus(before) && before.selection.eq(selection, true)) return true;
  const effect = setHtmlTableFocus.of(focus);
  const transaction = before.update({
    effects: effect,
    annotations: Transaction.addToHistory.of(false),
  });
  if (
    !transaction.changes.empty ||
    transaction.annotation(Transaction.addToHistory) !== false ||
    transaction.annotation(isolateHistory) !== undefined ||
    !transaction.effects.includes(effect) ||
    htmlTableContext(transaction.state) !== target.context ||
    !matchesFocus(transaction.state)
  )
    return false;
  return dispatchTableTransaction(view, transaction);
}

export function runHtmlTableCellInput(
  view: EditorView,
  target: HtmlTableTarget,
  row: number,
  column: number,
  from: number,
  to: number,
  text: string,
  kind: HtmlTableCellInputKind,
): HtmlTableCellInputResult {
  const content = currentEditableContent(view, target);
  if (!content) return { kind: "unavailable" };
  const plan = planHtmlTableCellInput(
    content,
    target.context.resources,
    row,
    column,
    from,
    to,
    text,
  );
  if (plan.kind === "rejected") return plan;
  return commitCellInput(view, target, content, row, column, plan, kind);
}

function commitCellInput(
  view: EditorView,
  target: HtmlTableTarget,
  content: HtmlTableContent,
  row: number,
  column: number,
  plan: Exclude<HtmlTableCellInputPlan, { kind: "rejected" }>,
  kind: HtmlTableCellInputKind,
  format?: { readonly anchor: number; readonly head: number },
): HtmlTableCellInputResult {
  const before = view.state;
  const table = content.grid.table;
  const anchor = htmlTableCellAt(content.grid, row, column);
  const focus: HtmlTableFocus = {
    tableFrom: table.syntax.from,
    row: anchor.row,
    column: anchor.column,
    anchor: format?.anchor ?? plan.offset,
    head: format?.head ?? plan.offset,
  };
  const matchesFocus = (state: typeof before) => {
    const actual = htmlTableFocus(state);
    return (
      actual?.tableFrom === focus.tableFrom &&
      actual.row === focus.row &&
      actual.column === focus.column &&
      actual.anchor === focus.anchor &&
      actual.head === focus.head &&
      htmlTableGridSelection(state) === null &&
      tableFocus(state) === null &&
      tableGridSelection(state) === null
    );
  };
  if (
    plan.kind === "noop" &&
    matchesFocus(before) &&
    before.selection.eq(
      EditorSelection.single(anchor.cell.body.from + plan.offset),
      true,
    )
  )
    return { kind: "noop" };
  const effect = setHtmlTableFocus.of(focus);
  if (plan.kind === "noop") {
    const transaction = before.update({
      effects: effect,
      annotations: Transaction.addToHistory.of(false),
    });
    if (
      !transaction.changes.empty ||
      transaction.annotation(Transaction.addToHistory) !== false ||
      transaction.annotation(isolateHistory) !== undefined ||
      !transaction.effects.includes(effect) ||
      htmlTableContext(transaction.state) !== target.context ||
      !matchesFocus(transaction.state)
    )
      return { kind: "unavailable" };
    return {
      kind: dispatchTableTransaction(view, transaction)
        ? "noop"
        : "unavailable",
    };
  }
  const events: Record<HtmlTableCellInputKind, string> = {
    type: "input.type",
    "delete-backward": "delete.backward",
    "delete-forward": "delete.forward",
    paste: "input.paste",
    cut: "delete.cut",
    composition: "input.type.compose.start",
  };
  const event = format ? "input.table.html.text-format" : events[kind];
  const isolated =
    !!format || kind === "paste" || kind === "cut" || kind === "composition";
  const selection = format
    ? EditorSelection.single(
        anchor.cell.body.from + format.anchor,
        anchor.cell.body.from + format.head,
      )
    : undefined;
  const expected = before.changes({
    ...plan.change,
    insert: Text.of(plan.change.insert.split("\n")),
  });
  const transaction = before.update({
    changes: expected,
    effects: effect,
    selection,
    annotations: [
      Transaction.userEvent.of(event),
      ...(isolated ? [isolateHistory.of("full")] : []),
    ],
  });
  if (
    !sameTableChanges(transaction.changes, expected) ||
    !transaction.newDoc.eq(expected.apply(before.doc)) ||
    !transaction.effects.includes(effect) ||
    transaction.annotation(Transaction.addToHistory) === false ||
    transaction.annotation(Transaction.userEvent) !== event ||
    transaction.annotation(isolateHistory) !==
      (isolated ? "full" : undefined) ||
    !matchesFocus(transaction.state) ||
    (selection && !transaction.newSelection.eq(selection, true))
  )
    return { kind: "unavailable" };
  const context = htmlTableContext(transaction.state);
  const entry = context?.tables.find(
    (entry) => entry.table.syntax.from === table.syntax.from,
  );
  if (
    context?.resources !== target.context.resources ||
    entry?.kind !== "table" ||
    entry.table.syntax.to !==
      table.syntax.to + expected.newLength - expected.length
  )
    return { kind: "unavailable" };
  return {
    kind: dispatchTableTransaction(view, transaction)
      ? "applied"
      : "unavailable",
  };
}

export interface HtmlTableTarget {
  readonly context: HtmlTableContext;
  readonly table: number;
}
export type HtmlTableAction =
  | { readonly kind: "merge" | "unmerge" }
  | { readonly kind: "resize"; readonly rows: number; readonly columns: number }
  | { readonly kind: "delete-table" }
  | { readonly kind: "format"; readonly format: HtmlTableFormatAction }
  | { readonly kind: "text-format"; readonly format: HtmlTextFormatAction }
  | HtmlTableTrackAction
  | ({ readonly kind: "reorder" } & HtmlTableReorderAction);
export interface HtmlTableMergeTicket {
  readonly target: HtmlTableTarget;
  readonly doc: Text;
  readonly selection: EditorSelection;
  readonly focus: HtmlTableFocus | null;
  readonly range: HtmlTableGridSelection;
  readonly discardedCells: readonly HtmlTableCell[];
}
type Plan =
  | HtmlTableMergePlan
  | HtmlTableTrackResult
  | HtmlTableReorderPlan
  | HtmlTableFormatPlan;
type HtmlTableCommitResult = { readonly kind: "applied" | "unavailable" };
export type HtmlTableActionResult =
  | { readonly kind: "applied" | "noop" | "unavailable" | "cancelled" }
  | Extract<Plan, { kind: "rejected" }>
  | {
      readonly kind: "confirmation-required";
      readonly ticket: HtmlTableMergeTicket;
    };

function currentContent(view: EditorView, target: HtmlTableTarget) {
  if (
    view.state.doc !== target.context.source ||
    htmlTableContext(view.state) !== target.context
  )
    return null;
  const entry = target.context.tables[target.table];
  return entry.kind === "table" ? entry.content : null;
}

function currentEditableContent(view: EditorView, target: HtmlTableTarget) {
  return view.state.readOnly || view.composing
    ? null
    : currentContent(view, target);
}

function commit(
  view: EditorView,
  target: HtmlTableTarget,
  plan: Extract<Plan, { kind: "change" }>,
  event = "input.table.html.structure",
  bookmark?: {
    focus: HtmlTableFocus;
    range: HtmlTableGridSelection | null;
  },
): HtmlTableCommitResult {
  const before = view.state,
    table = target.context.tables[target.table].table;
  const source = prefixHtmlTableReplacement(
    plan.source,
    table.continuationPrefix,
  );
  const changes = before.changes({
    ...table.syntax,
    insert: Text.of(source.split("\n")),
  });
  const anchor = htmlTableCellAt(
    plan.grid,
    plan.selection.top,
    plan.selection.left,
  );
  const focus: HtmlTableFocus = bookmark?.focus ?? {
    tableFrom: table.syntax.from,
    row: anchor.row,
    column: anchor.column,
    anchor: 0,
    head: 0,
  };
  const range: HtmlTableGridSelection | null = bookmark
    ? bookmark.range
    : {
        tableFrom: table.syntax.from,
        kind: "cells",
        anchor: { row: plan.selection.top, column: plan.selection.left },
        head: { row: plan.selection.bottom, column: plan.selection.right },
      };
  const effects = [
    setHtmlTableFocus.of(focus),
    setHtmlTableGridSelection.of(range),
  ];
  const selection = bookmark
    ? htmlTableFocusSelection(
        before.update({
          changes,
          effects,
          filter: false,
        }).state,
      )
    : null;
  if (bookmark && !selection) return { kind: "unavailable" };
  const transaction = before.update({
    changes,
    effects,
    selection: selection ?? undefined,
    annotations: [Transaction.userEvent.of(event), isolateHistory.of("full")],
  });
  if (
    transaction.annotation(Transaction.addToHistory) === false ||
    transaction.annotation(isolateHistory) !== "full" ||
    transaction.annotation(Transaction.userEvent) !== event ||
    !sameTableChanges(transaction.changes, changes) ||
    !transaction.newDoc.eq(changes.apply(before.doc)) ||
    effects.some((effect) => !transaction.effects.includes(effect))
  )
    return { kind: "unavailable" };
  const context = htmlTableContext(transaction.state);
  const entry = context?.tables.find(
    (entry) => entry.table.syntax.from === focus.tableFrom,
  );
  const actualFocus = htmlTableFocus(transaction.state),
    actualRange = htmlTableGridSelection(transaction.state);
  if (
    context?.resources !== target.context.resources ||
    entry?.kind !== "table" ||
    entry.table.syntax.to !== focus.tableFrom + source.length ||
    !actualFocus ||
    actualFocus.tableFrom !== focus.tableFrom ||
    actualFocus.row !== focus.row ||
    actualFocus.column !== focus.column ||
    actualFocus.anchor !== focus.anchor ||
    actualFocus.head !== focus.head ||
    (range
      ? actualRange?.tableFrom !== range.tableFrom ||
        actualRange.kind !== range.kind ||
        actualRange.anchor.row !== range.anchor.row ||
        actualRange.anchor.column !== range.anchor.column ||
        actualRange.head.row !== range.head.row ||
        actualRange.head.column !== range.head.column
      : actualRange !== null) ||
    (selection &&
      (!transaction.newSelection.eq(selection, true) ||
        !htmlTableFocusSelection(transaction.state)?.eq(selection, true)))
  )
    return { kind: "unavailable" };
  return {
    kind: dispatchTableTransaction(view, transaction)
      ? "applied"
      : "unavailable",
  };
}

function activeColumnTracks(state: EditorState, target: HtmlTableTarget) {
  if (htmlTableContext(state) !== target.context) return null;
  const entry = target.context.tables[target.table];
  if (entry.kind !== "table") return null;
  const range = htmlTableGridSelection(state);
  const focus = htmlTableFocus(state);
  const tableFrom = entry.table.syntax.from;
  if (range?.tableFrom === tableFrom)
    return {
      content: entry.content,
      first:
        range.kind === "rows"
          ? 0
          : Math.min(range.anchor.column, range.head.column),
      last:
        range.kind === "rows"
          ? entry.content.grid.columns - 1
          : Math.max(range.anchor.column, range.head.column),
    };
  return focus?.tableFrom === tableFrom
    ? { content: entry.content, first: focus.column, last: focus.column }
    : null;
}

export function htmlTableColumnAlignmentPressed(
  state: EditorState,
  target: HtmlTableTarget,
  alignment: HtmlTableColumnAlignment,
): boolean | "mixed" {
  const tracks = activeColumnTracks(state, target);
  return (
    !!tracks &&
    htmlTableColumnAlignmentState(
      htmlTableCellsInColumns(tracks.content, tracks.first, tracks.last),
      alignment,
    )
  );
}

export function runHtmlTableColumnAlignment(
  view: EditorView,
  target: HtmlTableTarget,
  alignment: HtmlTableColumnAlignment,
): HtmlTableCommitResult | Exclude<HtmlTableFormatPlan, { kind: "change" }> {
  if (!currentEditableContent(view, target)) return { kind: "unavailable" };
  const tracks = activeColumnTracks(view.state, target);
  if (!tracks) return { kind: "unavailable" };
  const plan = planHtmlTableColumnAlignment(
    tracks.content,
    target.context.resources,
    tracks.first,
    tracks.last,
    alignment,
  );
  return plan.kind === "change"
    ? commit(view, target, plan, "input.table.html.format", {
        focus: htmlTableFocus(view.state)!,
        range: htmlTableGridSelection(view.state),
      })
    : plan;
}

export function moveHtmlTableTracks(
  view: EditorView,
  target: HtmlTableTarget,
  move: TableTrackMove,
): void {
  const content = currentEditableContent(view, target);
  const focus = htmlTableFocus(view.state);
  if (!content || focus?.tableFrom !== content.grid.table.syntax.from) return;
  const range = htmlTableGridSelection(view.state);
  const bounds =
    htmlTableGridBounds(view.state) ??
    closeHtmlTableSelection(content.grid, {
      top: focus.row,
      bottom: focus.row,
      left: focus.column,
      right: focus.column,
    });
  const row = move.axis === "row";
  const first = row ? bounds.top : bounds.left;
  const last = row ? bounds.bottom : bounds.right;
  const size = row ? content.grid.rows : content.grid.columns;
  const destination = first + move.direction;
  if (destination < 0 || last + move.direction >= size) return;
  const plan = planHtmlTableReorder(content, {
    axis: move.axis,
    first,
    last,
    destination,
  });
  if (plan.kind !== "change") return;
  commit(view, target, plan, "input.table.html.structure", {
    focus: moveTableAddress(focus, move),
    range: range && {
      ...range,
      anchor: moveTableAddress(range.anchor, move),
      head: moveTableAddress(range.head, move),
    },
  });
}

export function runHtmlTableAction(
  view: EditorView,
  target: HtmlTableTarget,
  action: HtmlTableAction,
): HtmlTableActionResult {
  const content = currentEditableContent(view, target);
  if (!content) return { kind: "unavailable" };
  let plan: Plan;
  switch (action.kind) {
    case "delete-table": {
      const before = view.state,
        range = content.grid.table.syntax;
      const changes = before.changes(range);
      const selection = EditorSelection.cursor(range.from);
      const event = "input.table.html.structure";
      const transaction = before.update({
        changes,
        selection,
        annotations: [
          Transaction.userEvent.of(event),
          isolateHistory.of("full"),
        ],
      });
      if (
        !sameTableChanges(transaction.changes, changes) ||
        !transaction.newDoc.eq(changes.apply(before.doc)) ||
        !transaction.newSelection.main.eq(selection) ||
        transaction.annotation(Transaction.userEvent) !== event ||
        transaction.annotation(isolateHistory) !== "full" ||
        transaction.annotation(Transaction.addToHistory) === false ||
        htmlTableFocus(transaction.state) ||
        htmlTableGridSelection(transaction.state)
      )
        return { kind: "unavailable" };
      return {
        kind: dispatchTableTransaction(view, transaction)
          ? "applied"
          : "unavailable",
      };
    }
    case "resize": {
      const resized = planHtmlTableResize(content, action.rows, action.columns);
      if (resized.kind === "noop") return resized;
      plan = resized;
      break;
    }
    case "text-format": {
      const focus = htmlTableFocus(view.state);
      if (
        focus?.tableFrom !== content.grid.table.syntax.from ||
        focus.anchor === focus.head ||
        htmlTableGridSelection(view.state) ||
        tableGridSelection(view.state)
      )
        return { kind: "unavailable" };
      const textPlan = planHtmlTableTextFormat(
        content,
        target.context.resources,
        focus.row,
        focus.column,
        focus.anchor,
        focus.head,
        action.format,
      );
      if (textPlan.kind !== "change") return textPlan;
      return commitCellInput(
        view,
        target,
        content,
        focus.row,
        focus.column,
        { kind: "change", change: textPlan.change, offset: textPlan.head },
        "type",
        textPlan,
      );
    }
    case "format": {
      const range = htmlTableGridSelection(view.state);
      const focus = htmlTableFocus(view.state);
      const tableFrom = content.grid.table.syntax.from;
      const rectangle =
        range?.tableFrom === tableFrom
          ? htmlTableGridBounds(view.state)!
          : focus?.tableFrom === tableFrom
            ? closeHtmlTableSelection(content.grid, {
                top: focus.row,
                left: focus.column,
                bottom: focus.row,
                right: focus.column,
              })
            : null;
      if (!rectangle) return { kind: "unavailable" };
      plan = planHtmlTableFormat(
        content,
        target.context.resources,
        rectangle,
        action.format,
      );
      break;
    }
    case "merge":
    case "unmerge": {
      const range = htmlTableGridSelection(view.state);
      const focus = htmlTableFocus(view.state);
      const tableFrom = content.grid.table.syntax.from;
      const rectangle =
        range?.tableFrom === tableFrom
          ? htmlTableGridBounds(view.state)!
          : action.kind === "unmerge" && focus?.tableFrom === tableFrom
            ? closeHtmlTableSelection(content.grid, {
                top: focus.row,
                left: focus.column,
                bottom: focus.row,
                right: focus.column,
              })
            : null;
      if (!rectangle) return { kind: "unavailable" };
      const mergePlan = (
        action.kind === "merge" ? planHtmlTableMerge : planHtmlTableUnmerge
      )(content, rectangle);
      if (mergePlan.kind === "change" && mergePlan.discardedCells.length)
        return {
          kind: "confirmation-required",
          ticket: {
            target,
            doc: view.state.doc,
            selection: view.state.selection,
            focus,
            range: range!,
            discardedCells: mergePlan.discardedCells,
          },
        };
      plan = mergePlan;
      break;
    }
    case "reorder":
      plan = planHtmlTableReorder(content, action);
      break;
    default:
      plan = planHtmlTableTrack(content, action);
      break;
  }
  return plan.kind === "change"
    ? commit(
        view,
        target,
        plan,
        action.kind === "format"
          ? "input.table.html.format"
          : "input.table.html.structure",
      )
    : plan;
}
export function confirmHtmlTableMerge(
  view: EditorView,
  ticket: HtmlTableMergeTicket,
): HtmlTableActionResult {
  const content = currentEditableContent(view, ticket.target);
  if (
    !content ||
    view.state.doc !== ticket.doc ||
    view.state.selection !== ticket.selection ||
    htmlTableFocus(view.state) !== ticket.focus ||
    htmlTableGridSelection(view.state) !== ticket.range
  )
    return { kind: "unavailable" };
  const plan = planHtmlTableMerge(content, htmlTableGridBounds(view.state)!);
  return plan.kind === "change" ? commit(view, ticket.target, plan) : plan;
}
