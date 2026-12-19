import { ChangeSet, findClusterBreak } from "@codemirror/state";
import type { QuoteModel } from "./model";
import {
  finishQuotePlan,
  type CreatedQuoteBody,
  type QuoteEditPlan,
  type QuoteSelection,
} from "./editPlan";
import { quoteEditableRowAt } from "./paragraphs";
import { bodyTabAnchor, removeLastLeadingBodyTab } from "../paragraph/tab";

export function planQuoteReplace(
  model: QuoteModel,
  selection: QuoteSelection,
  insert: string,
  createdBodies: readonly CreatedQuoteBody[] = [],
): QuoteEditPlan | null {
  const from = Math.min(selection.anchor, selection.head);
  const to = Math.max(selection.anchor, selection.head);
  const row = quoteEditableRowAt(model, from, createdBodies);
  if (!row || to > row.line.to || model.source.sliceString(from, to) === insert)
    return null;
  const changes = [{ from, to, insert }];
  const caret = from + insert.length;
  const consumed = createdBodies.flatMap((body, index) =>
    body.lineFrom === row.line.from ? [index] : [],
  );
  const created: CreatedQuoteBody[] = [];
  if (!insert.includes("\n")) {
    const changed = ChangeSet.of(changes, model.source.length).apply(
      model.source,
    );
    const line = changed.lineAt(row.bodyFrom);
    if (row.bodyFrom === line.to)
      created.push({
        lineFrom: row.line.from,
        bodyFrom: row.bodyFrom,
        ownerFrom: model.quotes[row.quote].syntax.from,
        kind:
          createdBodies.find((body) => body.lineFrom === row.line.from)?.kind ??
          "paragraph",
      });
  }
  return finishQuotePlan(changes, caret, created, consumed);
}

export function planQuoteDelete(
  model: QuoteModel,
  position: number,
  direction: "backward" | "forward",
  createdBodies: readonly CreatedQuoteBody[] = [],
): QuoteEditPlan | null {
  const row = quoteEditableRowAt(model, position, createdBodies);
  if (!row) return null;
  const forward = direction === "forward";
  const lastTab = removeLastLeadingBodyTab(
    model.source,
    row.bodyFrom,
    position,
    direction,
  );
  if (lastTab) {
    const plan = planQuoteReplace(
      model,
      { anchor: lastTab.change.from, head: lastTab.change.to },
      lastTab.change.insert,
      createdBodies,
    )!;
    return {
      ...plan,
      selection: { anchor: lastTab.caret, head: lastTab.caret },
    };
  }
  const body = model.source.sliceString(row.bodyFrom, row.line.to);
  const tabAnchor = bodyTabAnchor(body);
  const anchoredStart = tabAnchor === 0 && position === row.bodyFrom + 1;
  if (
    forward
      ? position === row.line.to
      : position === row.bodyFrom || anchoredStart
  ) {
    const line = model.source.lineAt(position);
    const number = line.number + (forward ? 1 : -1);
    if (number < 1 || number > model.source.lines) return null;
    const adjacent = model.source.line(number);
    const other = model.rows.find((entry) => entry.line.from === adjacent.from);
    if (
      other?.quote !== row.quote ||
      row.parserOwner.name !== "Paragraph" ||
      other.parserOwner.from !== row.parserOwner.from ||
      other.parserOwner.to !== row.parserOwner.to
    )
      return null;
    const from = forward ? position : adjacent.to;
    const next = forward ? other : row;
    const nextBody = model.source.sliceString(next.bodyFrom, next.line.to);
    const to = next.bodyFrom + (bodyTabAnchor(nextBody) === 0 ? 1 : 0);
    return finishQuotePlan([{ from, to, insert: "" }], from);
  }
  const boundary =
    row.bodyFrom +
    findClusterBreak(body, position - row.bodyFrom, forward, true);
  return planQuoteReplace(
    model,
    { anchor: position, head: boundary },
    "",
    createdBodies,
  );
}
