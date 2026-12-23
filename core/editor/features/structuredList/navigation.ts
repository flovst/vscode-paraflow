import {
  EditorSelection,
  EditorState,
  StateEffect,
  StateField,
  type Extension,
  type SelectionRange,
  Transaction,
  type TransactionSpec,
} from "@codemirror/state";
import { ViewPlugin, type EditorView } from "@codemirror/view";
import { listBodyRowAt, listContext, type ListContext } from "./context";
import type { ListBlankRun } from "./blankRuns";
import { rowIndexAtOrAfter } from "./sourceModel";
import { ordinaryNodeAt } from "../../markdownContext";
import { quoteContext } from "../quote/context";
import { deferCodeCompositionEnd } from "../codeBlock/composition";
import { paragraphGapBoundary } from "../paragraph/navigation";
import { setHistorySelection } from "../../interaction/historySelection";
import {
  compositionProjectionEnd,
  deferCompositionProjectionEnd,
} from "../../interaction/compositionProjectionEnd";

export type ListNavigation = "home" | "end" | "left" | "right" | "up" | "down";

const composition = StateEffect.define<"start" | "end" | "blur">();
const composing = StateField.define({
  create: () => false,
  update(value, transaction) {
    if (transaction.reconfigured) value = false;
    for (const effect of transaction.effects)
      if (effect.is(composition)) value = effect.value === "start";
    return value;
  },
});

export function listNavigationComposing(state: EditorState): boolean {
  return state.field(composing, false) ?? false;
}

function normalizeQuote(state: EditorState, position: number): number {
  const rows = quoteContext(state)?.rows;
  if (!rows?.length) return position;
  const row = rows[rowIndexAtOrAfter(rows, position)];
  return row && row.line.from <= position
    ? Math.max(position, row.bodyFrom)
    : position;
}

function normalized(
  context: ListContext,
  position: number,
  state: EditorState,
  bias = 1,
): number {
  const row = listBodyRowAt(context, position);
  if (row) return Math.max(position, row.body.from);
  const gap = ownedListGap(context, position);
  if (gap?.opaqueBoundary) {
    const direction = bias > 0 ? 1 : -1;
    const boundary =
      direction > 0 ? gap.opaqueBoundary.after : gap.opaqueBoundary.before;
    const edge = paragraphGapBoundary(state, boundary, direction);
    return normalizeQuote(state, edge);
  }
  if (gap) {
    const next = rowIndexAtOrAfter(context.rows, position);
    return bias > 0
      ? context.rows[next].body.from
      : context.rows[next - 1].body.to;
  }
  return normalizeQuote(state, position);
}

function cursorAt(
  range: SelectionRange,
  head: number,
  assoc = range.assoc,
): SelectionRange {
  return EditorSelection.cursor(
    head,
    assoc,
    range.bidiLevel ?? undefined,
    range.goalColumn,
  );
}

const gaps = new WeakMap<readonly ListBlankRun[], Map<number, ListBlankRun>>();

function ownedListGap(context: ListContext, position: number) {
  const { blankRuns } = context;
  if (!blankRuns.length || position < blankRuns[0].rows[0].from) return;
  let byLine = gaps.get(blankRuns);
  if (!byLine) {
    byLine = new Map();
    for (const run of blankRuns)
      for (const row of run.rows)
        if (row.kind !== "editable" && !byLine.has(row.lineNumber))
          byLine.set(row.lineNumber, run);
    gaps.set(blankRuns, byLine);
  }
  return byLine.get(context.model.source.lineAt(position).number);
}

export function listSelectionFilter(
  transaction: Transaction,
): Transaction | readonly TransactionSpec[] {
  const context = listContext(transaction.state);
  if (
    !context ||
    listNavigationComposing(transaction.state) ||
    transaction.isUserEvent("input.type.compose") ||
    transaction.isUserEvent("undo") ||
    transaction.isUserEvent("redo") ||
    transaction.newSelection.ranges.length !== 1 ||
    !transaction.newSelection.main.empty ||
    transaction.effects.some(
      (effect) => effect.is(composition) && effect.value === "blur",
    )
  )
    return transaction;
  const ended = transaction.effects.some(
    (effect) => effect.is(composition) && effect.value === "end",
  );
  if (
    !transaction.selection &&
    !transaction.reconfigured &&
    !ended &&
    context === listContext(transaction.startState)
  )
    return transaction;
  const range = transaction.newSelection.main;
  const head = normalized(
    context,
    range.head,
    transaction.state,
    range.head >= transaction.startState.selection.main.head ? 1 : -1,
  );
  const assoc =
    transaction.isUserEvent("select.pointer") &&
    head === listBodyRowAt(context, head)?.body.from
      ? 1
      : range.assoc;
  if (head === range.head && assoc === range.assoc) return transaction;
  const selection = EditorSelection.create([cursorAt(range, head, assoc)]);
  // A newline can land in a folded list gap before its visible caret is projected.
  const recordProjectedCaret =
    transaction.docChanged &&
    transaction.annotation(Transaction.userEvent) === "input" &&
    ownedListGap(context, range.head) &&
    !transaction.effects.some((effect) => effect.is(setHistorySelection));
  return [
    transaction,
    {
      selection,
      effects: recordProjectedCaret ? setHistorySelection.of(selection) : [],
      sequential: true,
    },
  ];
}

const common: Extension = [
  composing,
  compositionProjectionEnd,
  EditorState.transactionFilter.of(listSelectionFilter),
  ViewPlugin.define(() => ({}), {
    eventObservers: {
      compositionstart(_event, view) {
        view.dispatch({ effects: composition.of("start") });
      },
      compositionend(_event, view) {
        const effect = composition.of("end");
        if (!deferCodeCompositionEnd(view, effect))
          deferCompositionProjectionEnd(view, effect);
      },
      blur(_event, view) {
        if (listNavigationComposing(view.state))
          view.dispatch({ effects: composition.of("blur") });
      },
    },
  }),
];

export function createStructuredListNavigationCommonExtension(): Extension {
  return common;
}

export function runListNavigation(
  view: EditorView,
  operation: ListNavigation,
  extend = false,
): boolean {
  if (
    view.composing ||
    view.compositionStarted ||
    listNavigationComposing(view.state) ||
    view.state.selection.ranges.length !== 1 ||
    (!extend && !view.state.selection.main.empty)
  )
    return false;
  const context = listContext(view.state);
  if (!context?.model.items.length) return false;
  const range = view.state.selection.main;
  const row = listBodyRowAt(context, range.head);
  const forward =
    operation === "end" || operation === "right" || operation === "down";
  let moved: SelectionRange;
  if (operation === "home" || operation === "end") {
    if (!row) return false;
    moved = view.moveToLineBoundary(range, forward, true);
    moved = cursorAt(
      moved,
      Math.max(row.body.from, Math.min(moved.head, row.body.to)),
    );
    if (operation === "end" && moved.head === range.head) return true;
  } else if (operation === "left" || operation === "right") {
    // A move inside an ordinary word cannot reach a marker or a hidden gap.
    if (
      !row &&
      range.head > 0 &&
      range.head < view.state.doc.length &&
      /^[a-zA-Z0-9\u3400-\u9fff]{2}$/.test(
        view.state.doc.sliceString(range.head - 1, range.head + 1),
      ) &&
      ordinaryNodeAt(context.tree, range.head)
    )
      return false;
    moved = view.moveByChar(range, forward);
    const target = listBodyRowAt(context, moved.head);
    const boundary =
      row && range.head > row.body.from && range.head < row.body.to
        ? view.moveToLineBoundary(range, forward, true)
        : null;
    const adjacent =
      boundary?.head === range.head
        ? view.moveToLineBoundary(moved, !forward, true)
        : null;
    if (ownedListGap(context, moved.head)) {
      moved = cursorAt(
        moved,
        normalized(context, moved.head, view.state, forward ? 1 : -1),
      );
    } else if (
      adjacent?.head === range.head &&
      adjacent.assoc !== range.assoc
    ) {
      moved = adjacent;
    } else if (
      !forward &&
      row &&
      range.head === row.body.from &&
      moved.head < row.body.from &&
      moved.head >= row.line.from
    ) {
      if (row.line.from === 0) return true;
      moved = cursorAt(moved, row.line.from - 1);
    } else if (target && moved.head < target.body.from) {
      moved = cursorAt(moved, target.body.from);
    } else return false;
  } else {
    // CM's third parameter is a pixel distance, not its persistent horizontal goal.
    moved = view.moveVertically(range, forward);
    if (row) {
      // When the horizontal goal falls in the marker gutter, hit-testing
      // can miss the entire next item. Keep the first visible body in range.
      const adjacent = forward ? row.line.to + 1 : row.line.from - 1;
      if (forward ? moved.head > adjacent : moved.head < adjacent) {
        const next = listBodyRowAt(context, adjacent);
        if (next && (forward ? moved.head > next.line.to : moved.head < next.line.from) &&
            view.lineBlockAt(next.body.from).height > 0)
          moved = cursorAt(moved, next.body.from);
      }
    }
    if (
      !row &&
      !listBodyRowAt(context, moved.head) &&
      !ownedListGap(context, moved.head)
    )
      return false;
    while (ownedListGap(context, moved.head)) {
      const from = EditorSelection.cursor(
        moved.head,
        moved.assoc,
        moved.bidiLevel ?? undefined,
        moved.goalColumn ?? range.goalColumn,
      );
      const next = view.moveVertically(from, forward);
      if (next.head === moved.head) break;
      moved = next;
    }
    moved = EditorSelection.cursor(
      normalized(context, moved.head, view.state, forward ? 1 : -1),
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
    userEvent: "select",
    scrollIntoView: true,
  });
  return true;
}
