import {
  EditorSelection,
  EditorState,
  Prec,
  type Extension,
  type SelectionRange,
  type Transaction,
  type TransactionSpec,
} from "@codemirror/state";
import { keymap, type EditorView } from "@codemirror/view";
import { quoteContext, type QuoteContext } from "./context";
import {
  quoteComposing,
  quoteLiveEnabled,
  quoteCompositionBlur,
} from "./draft";
import { quoteParagraphRuns } from "./paragraphs";
import {
  listBodyRowAt,
  listContext,
  type ListContext,
} from "../structuredList/context";

export type QuoteNavigation = "home" | "end" | "left" | "right" | "up" | "down";

function bodyRow(context: QuoteContext, position: number) {
  const from = context.model.source.lineAt(position).from;
  return context.rows.find((row) => row.line.from === from);
}
function bodyHead(
  context: QuoteContext,
  position: number,
  lists: ListContext | null,
): number {
  const row = bodyRow(context, position);
  const list = lists && listBodyRowAt(lists, position);
  return row
    ? Math.max(row.bodyFrom, position)
    : list
      ? Math.max(list.body.from, position)
      : position;
}
function normalized(
  context: QuoteContext,
  position: number,
  direction: number,
  lists: ListContext | null,
): number {
  const head = bodyHead(context, position, lists);
  for (const run of quoteParagraphRuns(context.model, context.createdBodies)) {
    if (
      run.kind === "leading" &&
      head === run.from &&
      !run.editableAnchors.includes(head)
    )
      return bodyHead(context, run.to, lists);
    const gap = run.gaps.find((gap) => gap.from < head && head < gap.to);
    if (gap)
      return bodyHead(
        context,
        direction
          ? direction > 0
            ? gap.to
            : gap.from
          : head - gap.from >= gap.to - head
            ? gap.to
            : gap.from,
        lists,
      );
  }
  return head;
}
function cursorAt(range: SelectionRange, head: number): SelectionRange {
  return EditorSelection.cursor(
    head,
    range.assoc,
    range.bidiLevel ?? undefined,
    range.goalColumn,
  );
}
export function quoteSelectionFilter(
  transaction: Transaction,
): Transaction | readonly TransactionSpec[] {
  const context = quoteContext(transaction.state);
  if (
    !transaction.state.facet(quoteLiveEnabled) ||
    !context ||
    quoteComposing(transaction.state) ||
    transaction.isUserEvent("input.type.compose") ||
    transaction.isUserEvent("undo") ||
    transaction.isUserEvent("redo") ||
    transaction.effects.some((effect) => effect.is(quoteCompositionBlur)) ||
    transaction.newSelection.ranges.length !== 1 ||
    !transaction.newSelection.main.empty
  )
    return transaction;
  if (
    !transaction.selection &&
    !transaction.reconfigured &&
    context === quoteContext(transaction.startState) &&
    quoteComposing(transaction.startState) === quoteComposing(transaction.state)
  )
    return transaction;
  const range = transaction.newSelection.main;
  const head = normalized(
    context,
    range.head,
    range.head - transaction.startState.selection.main.head,
    listContext(transaction.state),
  );
  return head === range.head
    ? transaction
    : [
        transaction,
        {
          selection: EditorSelection.create([cursorAt(range, head)]),
          sequential: true,
        },
      ];
}
const common: Extension =
  EditorState.transactionFilter.of(quoteSelectionFilter);
export function createQuoteNavigationCommonExtension(): Extension {
  return common;
}

export function runQuoteNavigation(
  view: EditorView,
  operation: QuoteNavigation,
  extend = false,
): boolean {
  const { state } = view;
  const context = quoteContext(state);
  if (
    !state.facet(quoteLiveEnabled) ||
    !context ||
    quoteComposing(state) ||
    view.composing ||
    view.compositionStarted ||
    state.selection.ranges.length !== 1 ||
    (!extend && !state.selection.main.empty)
  )
    return false;
  const range = state.selection.main;
  const row = bodyRow(context, range.head);
  const forward =
    operation === "right" || operation === "down" || operation === "end";
  let moved: SelectionRange;
  if (operation === "home" || operation === "end") {
    if (!row) return false;
    moved = view.moveToLineBoundary(range, forward, true);
    moved = cursorAt(
      moved,
      Math.max(row.bodyFrom, Math.min(row.line.to, moved.head)),
    );
    if (operation === "end" && moved.head === range.head) return false;
  } else {
    const vertical = operation === "up" || operation === "down";
    // Let list navigation resolve the adjacent item before a distant quote hit.
    const lists = listContext(state);
    if (vertical && !row && lists && listBodyRowAt(lists, range.head)) return false;
    moved = vertical
      ? view.moveVertically(range, forward)
      : view.moveByChar(range, forward);
    const gap = quoteParagraphRuns(context.model, context.createdBodies)
      .flatMap((run) => run.gaps)
      .find((gap) => {
        // A vertical hit at the left margin can skip a whole indented list.
        // Stop at the first body across the separator on this visual step.
        if (vertical && row && (forward
          ? gap.from === row.line.to && moved.head > gap.from
          : gap.to === row.bodyFrom && moved.head < gap.to)) return true;
        return forward
          ? gap.from <= range.head && range.head < gap.to
          : gap.from < range.head && range.head <= gap.to;
      });
    if (
      gap &&
      (!vertical || (forward ? moved.head > gap.from : moved.head < gap.to))
    ) {
      const target = forward ? gap.to : gap.from;
      const sameLine =
        vertical &&
        state.doc.lineAt(target).from === state.doc.lineAt(moved.head).from;
      moved = cursorAt(
        moved,
        sameLine
          ? normalized(
              context,
              moved.head,
              forward ? 1 : -1,
              listContext(state),
            )
          : bodyHead(context, target, listContext(state)),
      );
    } else if (
      !vertical &&
      !forward &&
      row &&
      range.head === row.bodyFrom &&
      moved.head < row.bodyFrom &&
      moved.head >= row.line.from
    ) {
      if (row.line.from === 0) return true;
      moved = cursorAt(
        moved,
        normalized(context, row.line.from - 1, -1, listContext(state)),
      );
    } else {
      if (!row && !bodyRow(context, moved.head)) return false;
      const head = normalized(
        context,
        moved.head,
        forward ? 1 : -1,
        listContext(state),
      );
      if (!vertical && head === moved.head) return false;
      moved = cursorAt(moved, head);
    }
    if (vertical)
      moved = EditorSelection.cursor(
        moved.head,
        moved.assoc,
        moved.bidiLevel ?? undefined,
        moved.goalColumn ?? range.goalColumn,
      );
    if (moved.head === range.head && moved.assoc === range.assoc) return false;
  }
  const next = extend
    ? EditorSelection.range(
        range.anchor,
        moved.head,
        moved.goalColumn,
        moved.bidiLevel ?? undefined,
        moved.assoc,
      )
    : moved;
  view.dispatch({
    selection: EditorSelection.create([next]),
    scrollIntoView: true,
    userEvent: "select",
  });
  return true;
}
export function createQuoteNavigationExtension(): Extension {
  return Prec.highest(
    keymap.of(
      (["home", "end", "left", "right", "up", "down"] as QuoteNavigation[]).map(
        (operation) => ({
          key:
            operation === "home"
              ? "Home"
              : operation === "end"
                ? "End"
                : `Arrow${operation[0].toUpperCase()}${operation.slice(1)}`,
          run: (view: EditorView) => runQuoteNavigation(view, operation),
          shift: (view: EditorView) =>
            runQuoteNavigation(view, operation, true),
        }),
      ),
    ),
  );
}
