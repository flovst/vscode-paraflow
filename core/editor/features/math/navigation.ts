import { ensureSyntaxTree } from "@codemirror/language";
import {
  EditorSelection,
  EditorState,
  Transaction,
  type Extension,
  type SelectionRange,
} from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { createContainerSource } from "../../containerSource";
import { firstMathEndingAtOrAfter } from "../../../markdown/mathSource";
import { setHistorySelection } from "../../interaction/historySelection";
import type { MarkdownNode } from "../../markdownContext";
import { headingState, normalizeHeadingCaret } from "../heading/projection";
import { calloutContext } from "../callout/context";
import { calloutHiddenRanges } from "../callout/folding";
import { codeContext } from "../codeBlock/context";
import { paragraphRuns } from "../paragraph";
import { listBodyRowAt, listContext } from "../structuredList/context";
import { quoteBodyRowAt, quoteContext } from "../quote/context";
import { listNavigationComposing } from "../structuredList/navigation";
import { quoteComposing, quoteLiveEnabled } from "../quote/draft";
import { mathInputComposing } from ".";
import { mathContext } from "./context";
import { finishMathPlan } from "./editPlan";
import { mathSourceCaretAt } from "./sourceCaret";
import { emptyMathBlockAt, mathVirtualBodyAt, registerMathVirtualBody } from "./state";
import { dispatchMathPlan } from "./transaction";

export type MathNavigation = "home" | "end" | "left" | "right" | "up" | "down";
interface Entry {
  readonly from: number;
  readonly to: number;
  readonly bodyFrom: number | null;
  readonly bodyTo: number | null;
  readonly expression: number | null;
}
function cursorAt(range: SelectionRange, head: number): SelectionRange {
  return EditorSelection.cursor(
    head,
    range.assoc,
    range.bidiLevel ?? undefined,
    range.goalColumn,
  );
}

function moveWithinWrappedMathRow(
  view: EditorView,
  range: SelectionRange,
  moved: SelectionRange,
  from: number,
  to: number,
  forward: boolean,
): SelectionRange {
  if (from <= moved.head && moved.head <= to) return moved;
  const current = view.coordsAtPos(
    range.head,
    range.head === from ? 1 : range.assoc || -1,
  );
  const boundary = view.coordsAtPos(forward ? to : from, forward ? -1 : 1);
  if (!current || !boundary) return moved;
  if (forward ? current.bottom >= boundary.bottom : current.top <= boundary.top)
    return moved;

  const { node } = view.domAtPos(range.head);
  const row = (
    node.nodeType === 1 ? (node as Element) : node.parentElement
  )?.closest(".paraflow-math-source-row");
  if (!row) return moved;
  const window = view.dom.ownerDocument!.defaultView!;
  const lineHeight = parseFloat(window.getComputedStyle(row)!.lineHeight);
  const y =
    (current.top + current.bottom) / 2 + (forward ? lineHeight : -lineHeight);
  const left = view.contentDOM.getBoundingClientRect().left;
  const goal = moved.goalColumn ?? range.goalColumn ?? current.left - left;
  const hit = mathSourceCaretAt(view, left + goal + 0.5, y);
  return hit && from <= hit.head && hit.head <= to
    ? EditorSelection.cursor(hit.head, hit.assoc, undefined, goal)
    : moved;
}

/** Traverse actual container children, including MathBlock nested in Task. */
function entries(state: EditorState): readonly Entry[] {
  const model = mathContext(state);
  const tree = model && ensureSyntaxTree(state, state.doc.length, 50);
  if (!model || !tree) return [];
  const lists = listContext(state),
    quotes = quoteContext(state);
  const headings = state.field(headingState, false)?.headings ?? [];
  const codes = codeContext(state)?.blocks ?? [];
  const callouts = calloutContext(state)?.callouts ?? [];
  const titles = new Map(
    callouts.flatMap((callout) =>
      callout.header
        ? [[callout.header.syntax.from, callout.header.title]]
        : [],
    ),
  );
  const hidden = calloutHiddenRanges(state);
  const result: Entry[] = [];
  const visit = (node: MarkdownNode): void => {
    if (hidden.some((range) => range.from < node.from && node.to <= range.to))
      return;
    if (
      /^(Document|Blockquote|BulletList|OrderedList|ListItem|Task)$/.test(
        node.name,
      )
    ) {
      const before = result.length;
      for (let child = node.firstChild; child; child = child.nextSibling)
        visit(child);
      if (
        result.length === before &&
        (node.name === "ListItem" || node.name === "Blockquote")
      ) {
        const list = lists && listBodyRowAt(lists, node.from),
          quote = quotes && quoteBodyRowAt(quotes, node.from);
        const from = list?.body.from ?? quote?.bodyFrom ?? null;
        result.push({
          from: node.from,
          to: node.to,
          bodyFrom: from,
          bodyTo: from,
          expression: null,
        });
      }
      return;
    }
    if (/^(QuoteMark|ListMark|TaskMarker)$/.test(node.name)) return;
    const index = node.name === "MathBlock" ? firstMathEndingAtOrAfter(model, node.to) : -1;
    const value = model.expressions[index];
    if (value?.display && value.editable && value.syntax.from === node.from && value.syntax.to === node.to) {
      const first = value.rows[0];
      const from =
        first?.partialTab?.from ??
        first?.body.from ??
        state.doc.lineAt(value.opening.from).to;
      result.push({
        from: node.from,
        to: node.to,
        bodyFrom: from,
        bodyTo: value.rows.at(-1)?.body.to ?? from,
        expression: index,
      });
      return;
    }
    const code = codes.find(
      (value) => value.syntax.from === node.from && value.syntax.to === node.to,
    );
    if (code) {
      const from =
        code.rows[0]?.partialTab?.from ??
        code.rows[0]?.body.from ??
        code.opening!.line.to;
      result.push({
        from: node.from,
        to: node.to,
        bodyFrom: from,
        bodyTo: code.rows.at(-1)?.body.to ?? from,
        expression: null,
      });
      return;
    }
    const heading = headings.find(
      (value) => value.from === node.from && value.to === node.to,
    );
    let bodyFrom: number | null = heading?.contentFrom ?? null;
    if (node.name === "Paragraph") {
      const title = titles.get(node.from);
      const list = lists && listBodyRowAt(lists, node.from),
        quote = quotes && quoteBodyRowAt(quotes, node.from);
      if (title) bodyFrom = title.from;
      else if (list) bodyFrom = Math.max(node.from, list.body.from);
      else if (quote) bodyFrom = Math.max(node.from, quote.bodyFrom);
      else if (node.parent?.name === "Document") bodyFrom = node.from;
    }
    result.push({
      from: node.from,
      to: node.to,
      bodyFrom,
      bodyTo:
        bodyFrom === null
          ? null
          : (heading?.contentTo ??
            hidden.find(
              (range) => node.from < range.from && range.from < node.to,
            )?.from ??
            node.to),
      expression: null,
    });
  };
  visit(tree.topNode);
  for (const body of [
    ...(lists?.createdBodies ?? []),
    ...(quotes?.createdBodies ?? []),
  ])
    if (
      !result.some(
        (entry) => entry.from <= body.bodyFrom && body.bodyFrom <= entry.to,
      )
    )
      result.push({
        from: body.bodyFrom,
        to: body.bodyFrom,
        bodyFrom: body.bodyFrom,
        bodyTo: body.bodyFrom,
        expression: null,
      });
  return result.sort((a, b) => a.from - b.from);
}

function normalized(state: EditorState, position: number): number {
  const model = mathContext(state);
  if (!model) return position;
  // Include container prefixes and trailing spaces on the fence line.
  const line = state.doc.lineAt(position);
  for (let i = firstMathEndingAtOrAfter(model, line.from); i < model.expressions.length; i++) {
    const value = model.expressions[i];
    if (value.syntax.from > line.to) break;
    if (!value.display || !value.editable) continue;
    const first = value.rows[0],
      last = value.rows.at(-1);
    const from =
      first?.partialTab?.from ??
      first?.body.from ??
      state.doc.lineAt(value.opening.from).to;
    const opening = state.doc.lineAt(value.opening.from),
      closing = state.doc.lineAt(value.closing.from);
    if (opening.from <= position && position <= opening.to) return from;
    if (closing.from <= position && position <= closing.to)
      return last?.body.to ?? from;
    const row = value.rows.find(
      (row) => row.line.from <= position && position <= row.line.to,
    );
    if (row) return Math.max(position, row.partialTab?.from ?? row.body.from);
  }
  if (!/^[\s>]*$/.test(line.text)) return position;
  if (
    paragraphRuns(state).some((run) => run.editableAnchors.includes(position))
  )
    return position;
  const siblings = entries(state);
  for (let index = 1; index < siblings.length; index += 1) {
    const before = siblings[index - 1],
      after = siblings[index];
    // Multiple physical blank rows retain their ordinary editing positions.
    if (
      (before.expression === null && after.expression === null) ||
      before.bodyTo === null ||
      after.bodyFrom === null ||
      state.doc.lineAt(after.from).number -
        state.doc.lineAt(before.to).number !==
        2
    )
      continue;
    if (before.to < position && position < after.from)
      return position - before.to >= after.from - position
        ? after.bodyFrom
        : before.bodyTo;
  }
  return position;
}

export function createMathNavigationExtension(): Extension {
  return EditorState.transactionFilter.of((transaction) => {
    if (
      transaction.docChanged ||
      transaction.annotation(Transaction.remote) ||
      listNavigationComposing(transaction.state) ||
      (transaction.state.facet(quoteLiveEnabled) &&
        quoteComposing(transaction.state)) ||
      (!transaction.selection && !transaction.reconfigured) ||
      transaction.isUserEvent("undo") ||
      transaction.isUserEvent("redo") ||
      transaction.isUserEvent("input.type.compose") ||
      transaction.newSelection.ranges.length !== 1 ||
      !transaction.newSelection.main.empty
    )
      return transaction;
    const range = transaction.newSelection.main;
    const head = normalized(transaction.state, range.head);
    return head === range.head
      ? transaction
      : [
          transaction,
          {
            selection: EditorSelection.create([cursorAt(range, head)]),
            sequential: true,
          },
        ];
  });
}

function exitEOF(
  view: EditorView,
  entry: Entry,
  moved: SelectionRange,
  extend: boolean,
): void {
  const state = view.state;
  const model = mathContext(state)!;
  const value = model.expressions[entry.expression!];
  const closing = state.doc.lineAt(value.closing.from);
  const trailing =
    closing.to < state.doc.length ? state.doc.line(closing.number + 1) : null;
  const prefix = model.continuationPrefix(entry.expression!, closing.number);
  const existing = trailing?.text === prefix || trailing?.text === "";
  // An existing EOF row can receive a selection without creating source.
  const insert = existing
    ? trailing!.text === prefix
      ? ""
      : prefix
    : "\n" + prefix;
  if (insert && (extend || state.readOnly)) return;
  const from = existing ? trailing!.to : state.doc.length;
  const caret = from + insert.length;
  const selection = EditorSelection.create([
    extend
      ? EditorSelection.range(
          state.selection.main.anchor,
          caret,
          moved.goalColumn,
          moved.bidiLevel ?? undefined,
          moved.assoc,
        )
      : cursorAt(moved, caret),
  ]);
  if (state.readOnly || extend) {
    view.dispatch({ selection, userEvent: "select", scrollIntoView: true });
    return;
  }
  const tree = ensureSyntaxTree(state, state.doc.length, 50)!;
  let node = tree.resolveInner(value.opening.from, 1);
  while (node.name !== "MathBlock") node = node.parent!;
  const path = createContainerSource(state.doc, tree).ancestors(node, closing);
  const owner = path.at(-1);
  const lineFrom = existing ? trailing!.from : state.doc.length + 1;
  const list =
    owner?.kind === "list"
      ? listContext(state)?.model.items.find(
          (item) => item.syntax.from === owner.syntax.from,
        )
      : null;
  dispatchMathPlan(
    view,
    finishMathPlan(
      insert ? [{ from, to: from, insert }] : [],
      caret,
      owner ? null : caret,
      owner?.kind === "list"
        ? {
            lineFrom,
            bodyFrom: caret,
            ownerFrom: list!.prefix.full.from,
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
    ),
    "input",
    insert ? [setHistorySelection.of(selection)] : [],
    selection,
  );
}

export function runMathNavigation(
  view: EditorView,
  operation: MathNavigation,
  extend = false,
): boolean {
  const state = view.state,
    model = mathContext(state),
    range = state.selection.main;
  if (
    !model ||
    !model.expressions.some((value) => value.display && value.editable) ||
    mathInputComposing(view) ||
    state.selection.ranges.length !== 1 ||
    (!extend && !range.empty)
  )
    return false;
  const all = entries(state);
  const index = all.findIndex(
    (entry) =>
      entry.bodyFrom !== null &&
      entry.bodyFrom <= range.head &&
      range.head <= entry.bodyTo!,
  );
  const entry = all[index];
  const forward =
    operation === "end" || operation === "right" || operation === "down";
  const vertical = operation === "up" || operation === "down";
  const homeEnd = operation === "home" || operation === "end";
  let moved: SelectionRange;
  if (homeEnd) {
    if (entry?.expression === null || !entry) return false;
    const value = model.expressions[entry.expression];
    const row = value.rows.find(
      (row) => row.line.from <= range.head && range.head <= row.line.to,
    );
    if (!row) return !!mathVirtualBodyAt(state, range.head);
    moved = view.moveToLineBoundary(range, forward, true);
    moved = cursorAt(
      moved,
      Math.max(
        row.partialTab?.from ?? row.body.from,
        Math.min(row.body.to, moved.head),
      ),
    );
  } else {
    moved = vertical
      ? view.moveVertically(range, forward)
      : view.moveByChar(range, forward);
    if (
      calloutHiddenRanges(state).some(
        (range) => range.from < moved.head && moved.head <= range.to,
      )
    )
      return false;
    if (vertical)
      moved = EditorSelection.cursor(
        moved.head,
        moved.assoc,
        moved.bidiLevel ?? undefined,
        moved.goalColumn ?? range.goalColumn,
      );
    if (entry && entry.expression !== null) {
      const value = model.expressions[entry.expression];
      if (!value.rows.length && !mathVirtualBodyAt(state, range.head))
        return false;
      const rowIndex = value.rows.findIndex(
          (row) => row.line.from <= range.head && range.head <= row.line.to,
        ),
        row = value.rows[rowIndex];
      const other = value.rows[rowIndex + (forward ? 1 : -1)];
      if (vertical && row)
        moved = moveWithinWrappedMathRow(
          view,
          range,
          moved,
          row.body.from,
          row.body.to,
          forward,
        );
      if (
        vertical &&
        row &&
        other &&
        !(row.body.from <= moved.head && moved.head <= row.body.to)
      ) {
        const from = other.partialTab?.from ?? other.body.from;
        const to = other.body.to;
        if (other.line.from <= moved.head && moved.head <= other.line.to) {
          moved = cursorAt(moved, Math.max(from, Math.min(to, moved.head)));
        } else {
          const edge = view.coordsAtPos(forward ? from : to, forward ? 1 : -1);
          const goal = moved.goalColumn;
          const hit =
            edge && goal !== undefined
              ? mathSourceCaretAt(
                  view,
                  view.contentDOM.getBoundingClientRect().left + goal,
                  (edge.top + edge.bottom) / 2,
                )
              : null;
          const column = range.head - row.body.from;
          moved = cursorAt(
            moved,
            hit && from <= hit.head && hit.head <= to
              ? hit.head
              : Math.max(from, Math.min(to, other.body.from + column)),
          );
        }
      } else if (
        !vertical &&
        row &&
        other &&
        range.head ===
          (forward ? row.body.to : (row.partialTab?.from ?? row.body.from))
      )
        moved = cursorAt(
          moved,
          forward ? (other.partialTab?.from ?? other.body.from) : other.body.to,
        );
      else if (
        forward
          ? moved.head > entry.bodyTo! ||
            (!vertical && range.head === entry.bodyTo)
          : moved.head < entry.bodyFrom! ||
            (!vertical && range.head === entry.bodyFrom)
      ) {
        const adjacent = all[index + (forward ? 1 : -1)];
        if (!adjacent) {
          if (forward) exitEOF(view, entry, moved, extend);
          return true;
        }
        const target = forward ? adjacent.bodyFrom : adjacent.bodyTo;
        if (target === null) return true;
        const line = state.doc.lineAt(target);
        let head = target;
        if (vertical && state.doc.lineAt(moved.head).number === line.number) {
          const list = listContext(state),
            quote = quoteContext(state);
          const first = list && listBodyRowAt(list, moved.head),
            second = quote && quoteBodyRowAt(quote, moved.head);
          head = Math.max(
            first?.body.from ?? second?.bodyFrom ?? line.from,
            Math.min(line.to, moved.head),
          );
        }
        moved = cursorAt(
          moved,
          normalizeHeadingCaret(state, head, forward ? 1 : -1),
        );
      } else moved = cursorAt(moved, normalized(state, moved.head));
    } else {
      const adjacent = all[index + (forward ? 1 : -1)];
      if (
        entry &&
        adjacent &&
        adjacent.expression !== null &&
        (forward ? moved.head > entry.bodyTo! : moved.head < entry.bodyFrom!)
      ) {
        const value = model.expressions[adjacent.expression];
        const row = forward ? value.rows[0] : value.rows.at(-1);
        const target = forward ? adjacent.bodyFrom! : adjacent.bodyTo!;
        moved = cursorAt(
          moved,
          vertical &&
            row &&
            row.line.from <= moved.head &&
            moved.head <= row.line.to
            ? Math.max(
                row.partialTab?.from ?? row.body.from,
                Math.min(row.body.to, moved.head),
              )
            : target,
        );
      } else {
        const head = normalized(state, moved.head);
        if (head === moved.head) return false;
        moved = cursorAt(moved, head);
      }
    }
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
  const virtual = emptyMathBlockAt(state, moved.head);
  view.dispatch({
    selection: EditorSelection.create([next]),
    effects: virtual ? [registerMathVirtualBody.of(moved.head)] : [],
    userEvent: "select",
    scrollIntoView: true,
  });
  return true;
}
