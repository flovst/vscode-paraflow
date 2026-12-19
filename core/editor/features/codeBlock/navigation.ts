import {
  EditorSelection,
  EditorState,
  Prec,
  type Extension,
  type SelectionRange,
} from "@codemirror/state";
import { keymap, type EditorView } from "@codemirror/view";
import { codeContext } from "./context";
import { codeDraftAt } from "./draft";
import { codeNavigationEntries, planCodeGapBackspace } from "./gapPlan";
import { finishCodePlan } from "./editPlan";
import { dispatchCodePlan } from "./transaction";
import { codeBlockOptions, registerCodeVirtualBody } from "./state";
import { listBodyRowAt, listContext } from "../structuredList/context";
import { quoteBodyRowAt, quoteContext } from "../quote/context";
import { normalizeHeadingCaret } from "../heading/projection";
import { setHistorySelection } from "../../interaction/historySelection";
import { listNavigationComposing } from "../structuredList/navigation";
import { quoteComposing, quoteLiveEnabled } from "../quote/draft";
import type { CodeBlockModel } from "./model";
import { codeBodyAt } from "./sourceModel";

export type CodeNavigation = "home" | "end" | "left" | "right" | "up" | "down";
function composing(state: EditorState): boolean {
  return (
    listNavigationComposing(state) ||
    (state.facet(quoteLiveEnabled) && quoteComposing(state))
  );
}
function cursorAt(range: SelectionRange, head: number): SelectionRange {
  return EditorSelection.cursor(
    head,
    range.assoc,
    range.bidiLevel ?? undefined,
    range.goalColumn,
  );
}

function outsideTarget(
  view: EditorView,
  moved: SelectionRange,
  target: number,
  vertical: boolean,
  forward: boolean,
): SelectionRange {
  let head = target;
  const line = view.state.doc.lineAt(target);
  if (vertical && view.state.doc.lineAt(moved.head).from === line.from) {
    const lists = listContext(view.state),
      quotes = quoteContext(view.state);
    const list = lists && listBodyRowAt(lists, moved.head);
    const quote = quotes && quoteBodyRowAt(quotes, moved.head);
    head = Math.max(
      list?.body.from ?? quote?.bodyFrom ?? line.from,
      Math.min(line.to, moved.head),
    );
  }
  return cursorAt(
    moved,
    normalizeHeadingCaret(view.state, head, forward ? 1 : -1),
  );
}

function normalized(
  state: EditorState,
  position: number,
  direction: number,
): number {
  const model = codeContext(state);
  if (!model) return position;
  const draft = codeDraftAt(state);
  for (const block of model.blocks) {
    if (draft && block.opening?.mark.from === draft.mark.from) continue;
    const first =
      block.rows[0]?.partialTab?.from ??
      block.rows[0]?.body.from ??
      block.opening!.line.to;
    const last = block.rows.at(-1)?.body.to ?? first;
    if (
      block.opening &&
      block.opening.line.from <= position &&
      position <= block.opening.line.to
    )
      return first;
    if (
      block.closing &&
      block.closing.line.from <= position &&
      position <= block.closing.line.to
    )
      return last;
    const row = block.rows.find(
      (row) => row.line.from <= position && position <= row.line.to,
    );
    if (row) return Math.max(position, row.partialTab?.from ?? row.body.from);
  }
  const entries = codeNavigationEntries(state);
  for (let index = 1; index < entries.length; index += 1) {
    const before = entries[index - 1],
      after = entries[index];
    if (
      (before.code === null && after.code === null) ||
      before.bodyTo === null ||
      after.bodyFrom === null
    )
      continue;
    if (before.to < position && position < after.from)
      return direction > 0
        ? after.bodyFrom
        : direction < 0
          ? before.bodyTo
          : position - before.to >= after.from - position
            ? after.bodyFrom
            : before.bodyTo;
  }
  return position;
}

export function createCodeBlockNavigationExtension(): Extension {
  return [
    EditorState.transactionFilter.of((transaction) => {
      if (
        transaction.docChanged ||
        composing(transaction.state) ||
        transaction.isUserEvent("input.type.compose") ||
        transaction.isUserEvent("undo") ||
        transaction.isUserEvent("redo") ||
        transaction.newSelection.ranges.length !== 1 ||
        !transaction.newSelection.main.empty ||
        (!transaction.selection && !transaction.reconfigured)
      )
        return transaction;
      const range = transaction.newSelection.main;
      const head = normalized(
        transaction.state,
        range.head,
        range.head - transaction.startState.selection.main.head,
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
    }),
    Prec.highest(
      keymap.of(
        (["home", "end", "left", "right", "up", "down"] as const).map(
          (operation) => ({
            key:
              operation === "home"
                ? "Home"
                : operation === "end"
                  ? "End"
                  : `Arrow${operation[0].toUpperCase()}${operation.slice(1)}`,
            run: (view) => runCodeNavigation(view, operation),
            shift: (view) => runCodeNavigation(view, operation, true),
          }),
        ),
      ),
    ),
  ];
}

function exitEOF(
  view: EditorView,
  model: CodeBlockModel,
  index: number,
  moved: SelectionRange,
): void {
  const state = view.state;
  const block = model.blocks[index];
  const append =
    (block.closing?.line.to ?? block.syntax.to) === state.doc.length;
  if (append && state.readOnly) return;
  const line = state.doc.lineAt(state.doc.length);
  const ancestors = model.containerLine(index, line.number);
  const ownerIndex = ancestors.findLastIndex((part) => part.prefix !== null);
  const owner = ancestors[ownerIndex];
  let prefix = owner ? state.doc.sliceString(line.from, owner.prefix!.to) : "";
  if (prefix.endsWith(">")) prefix += " ";
  const insert = append ? "\n" + prefix : "";
  const caret = state.doc.length + insert.length;
  const selection = EditorSelection.create([cursorAt(moved, caret)]);
  if (state.readOnly) {
    view.dispatch({
      selection,
      userEvent: "select",
      scrollIntoView: true,
    });
    return;
  }
  const lineFrom = append ? state.doc.length + 1 : line.from;
  const plan = finishCodePlan(
    insert ? [{ from: state.doc.length, to: state.doc.length, insert }] : [],
    caret,
    owner ? null : caret,
    owner?.kind === "list"
      ? {
          lineFrom,
          bodyFrom: caret,
          ownerFrom: model.listSource(index, ownerIndex).origin,
          kind: "additional",
        }
      : null,
    owner?.kind === "quote"
      ? {
          lineFrom,
          bodyFrom: caret,
          ownerFrom: owner.syntax.from,
          kind: "paragraph",
        }
      : null,
  );
  dispatchCodePlan(
    view,
    plan,
    "input",
    [setHistorySelection.of(selection)],
    selection,
  );
}

export function runCodeNavigation(
  view: EditorView,
  operation: CodeNavigation,
  extend = false,
): boolean {
  const state = view.state;
  const model = codeContext(state);
  if (
    !model ||
    composing(state) ||
    view.composing ||
    view.compositionStarted ||
    state.selection.ranges.length !== 1
  )
    return false;
  const range = state.selection.main;
  if (!extend && !range.empty) {
    const anchor = codeBodyAt(model, range.anchor);
    const head = codeBodyAt(model, range.head);
    if (
      (operation !== "home" && operation !== "end") ||
      !anchor ||
      !head ||
      anchor.block !== head.block
    )
      return false;
  }
  const entries = codeNavigationEntries(state);
  const entryIndex = entries.findIndex(
    (entry) =>
      entry.bodyFrom !== null &&
      entry.bodyFrom <= range.head &&
      range.head <= entry.bodyTo!,
  );
  const entry = entries[entryIndex];
  const forward =
    operation === "end" || operation === "right" || operation === "down";
  const vertical = operation === "up" || operation === "down";
  let moved: SelectionRange;
  if (operation === "home" || operation === "end") {
    if (entry?.code === null || !entry) return false;
    const row = model.blocks[entry.code].rows.find(
      (row) => row.line.from <= range.head && range.head <= row.line.to,
    );
    if (!row) return true;
    const from = row.partialTab?.from ?? row.body.from;
    if (state.facet(codeBlockOptions).wordWrap) {
      moved = view.moveToLineBoundary(range, forward, true);
      moved = cursorAt(
        moved,
        Math.max(from, Math.min(row.body.to, moved.head)),
      );
    } else {
      // Global line wrapping measures viewport edges even for privately scrolling code.
      moved = EditorSelection.cursor(
        forward ? row.body.to : from,
        forward ? -1 : 1,
      );
    }
  } else {
    moved = vertical
      ? view.moveVertically(range, forward)
      : view.moveByChar(range, forward);
    const adjacent = entries[entryIndex + (forward ? 1 : -1)];
    if (entry?.code !== null && entry) {
      const block = model.blocks[entry.code];
      const rowIndex = block.rows.findIndex(
        (row) => row.line.from <= range.head && range.head <= row.line.to,
      );
      const row = block.rows[rowIndex];
      const otherRow = block.rows[rowIndex + (forward ? 1 : -1)];
      if (
        !vertical &&
        row &&
        otherRow &&
        range.head ===
          (forward ? row.body.to : (row.partialTab?.from ?? row.body.from))
      ) {
        moved = cursorAt(
          moved,
          forward
            ? (otherRow.partialTab?.from ?? otherRow.body.from)
            : otherRow.body.to,
        );
      } else if (
        (forward &&
          (range.head === entry.bodyTo || moved.head > entry.bodyTo!)) ||
        (!forward &&
          (range.head === entry.bodyFrom || moved.head < entry.bodyFrom!))
      ) {
        if (adjacent)
          moved = outsideTarget(
            view,
            moved,
            forward
              ? (adjacent.bodyFrom ?? adjacent.from)
              : (adjacent.bodyTo ?? adjacent.to),
            vertical,
            forward,
          );
        else {
          if (
            forward &&
            !adjacent &&
            !extend &&
            (block.closing || block.kind === "indented")
          ) {
            exitEOF(
              view,
              model,
              entry.code,
              vertical
                ? EditorSelection.cursor(
                    moved.head,
                    moved.assoc,
                    moved.bidiLevel ?? undefined,
                    moved.goalColumn ?? range.goalColumn,
                  )
                : moved,
            );
            return true;
          }
          return true;
        }
      } else
        moved = cursorAt(
          moved,
          normalized(state, moved.head, forward ? 1 : -1),
        );
    } else if (
      adjacent?.code !== null &&
      adjacent &&
      (forward ? range.head === entry?.bodyTo : moved.head < entry!.bodyFrom!)
    ) {
      moved = cursorAt(moved, forward ? adjacent.bodyFrom! : adjacent.bodyTo!);
    } else {
      const head = normalized(state, moved.head, forward ? 1 : -1);
      if (head === moved.head) return false;
      moved = cursorAt(moved, head);
    }
  }
  if (vertical)
    moved = EditorSelection.cursor(
      moved.head,
      moved.assoc,
      moved.bidiLevel ?? undefined,
      moved.goalColumn ?? range.goalColumn,
    );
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

export function runCodeGapBackspace(view: EditorView): boolean {
  if (
    composing(view.state) ||
    view.composing ||
    view.compositionStarted ||
    view.state.selection.ranges.length !== 1 ||
    !view.state.selection.main.empty
  )
    return false;
  const plan = planCodeGapBackspace(view.state, view.state.selection.main.head);
  if (!plan) return false;
  if (view.state.readOnly) return true;
  const model = codeContext(view.state)!;
  const virtual = model.blocks.find(
    (block) =>
      !block.rows.length && block.opening?.line.to === plan.selection.head,
  );
  dispatchCodePlan(
    view,
    plan,
    "delete.backward",
    virtual ? [registerCodeVirtualBody.of(plan.selection.head)] : [],
  );
  return true;
}
