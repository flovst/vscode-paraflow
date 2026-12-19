import { ChangeSet } from "@codemirror/state";
import type { ListModel } from "../structuredList/model";
import type { QuoteBodyRow, QuoteModel } from "./model";
import {
  finishQuotePlan,
  quotePrefixText,
  type CreatedQuoteBody,
  type QuoteEditPlan,
} from "./editPlan";
import { quoteEditableRowAt, quoteParagraphRuns } from "./paragraphs";
import { splitLeadingBodyTabs } from "../paragraph/tab";

function exitsToEmptyBody(row: QuoteBodyRow): boolean {
  const outerBodyFrom = row.ancestors
    .slice(0, -1)
    .reduce(
      (from, ancestor) => Math.max(from, ancestor.prefix?.to ?? from),
      row.line.from,
    );
  return outerBodyFrom === row.ancestors.at(-1)!.prefix!.from;
}

function receiver(
  model: QuoteModel,
  row: QuoteBodyRow,
  mapped: ChangeSet,
  caret: number,
  listModel: ListModel | null,
  rewrittenFrom?: number,
): Pick<QuoteEditPlan, "outerParagraphAnchor" | "outerListBody"> & {
  createdBodies: CreatedQuoteBody[];
} {
  const empty = exitsToEmptyBody(row);
  const parent = row.ancestors.at(-2);
  if (!empty)
    return {
      createdBodies: [],
      outerParagraphAnchor: null,
      outerListBody: null,
    };
  if (!parent)
    return {
      createdBodies: [],
      outerParagraphAnchor: caret,
      outerListBody: null,
    };
  const lineFrom = mapped.apply(model.source).lineAt(caret).from;
  if (parent.kind === "list") {
    const item = listModel!.items.find(
      (entry) => entry.syntax.from === parent.syntax.from,
    )!;
    return {
      createdBodies: [],
      outerParagraphAnchor: null,
      outerListBody: {
        lineFrom,
        bodyFrom: caret,
        ownerFrom: mapped.mapPos(item.prefix.full.from, -1),
        kind: "additional",
      },
    };
  }
  return {
    outerParagraphAnchor: null,
    outerListBody: null,
    createdBodies: [
      {
        lineFrom,
        bodyFrom: caret,
        ownerFrom:
          rewrittenFrom !== undefined && parent.syntax.from >= rewrittenFrom
            ? rewrittenFrom + parent.syntax.from - row.line.from
            : mapped.mapPos(parent.syntax.from, -1),
        kind: "paragraph",
      },
    ],
  };
}

function removeInnermostPrefix(
  model: QuoteModel,
  row: QuoteBodyRow,
  records: readonly CreatedQuoteBody[],
  listModel: ListModel | null,
): QuoteEditPlan {
  const prefix = row.ancestors.at(-1)!.prefix!;
  const changes = [{ from: prefix.from, to: prefix.to, insert: "" }];
  const mapped = ChangeSet.of(changes, model.source.length);
  const caret = prefix.from;
  const consumed: number[] = [];
  const receiving = receiver(model, row, mapped, caret, listModel);
  const created = receiving.createdBodies;
  const quote = model.quotes[row.quote];
  const nextPrefix = quote.prefixes.find((part) => part.from > row.line.to);
  records.forEach((body, index) => {
    if (body.lineFrom === row.line.from) consumed.push(index);
    else if (
      nextPrefix &&
      body.ownerFrom === quote.syntax.from &&
      body.lineFrom > row.line.from
    ) {
      consumed.push(index);
      created.push({
        ...body,
        lineFrom: mapped.mapPos(body.lineFrom, -1),
        bodyFrom: mapped.mapPos(body.bodyFrom, -1),
        ownerFrom: mapped.mapPos(nextPrefix.from, -1),
      });
    }
  });
  return finishQuotePlan(
    changes,
    caret,
    created,
    consumed,
    receiving.outerParagraphAnchor,
    receiving.outerListBody,
  );
}

function exitQuote(
  model: QuoteModel,
  row: QuoteBodyRow,
  records: readonly CreatedQuoteBody[],
  listModel: ListModel | null,
): QuoteEditPlan {
  const run = quoteParagraphRuns(model, records).find(
    (entry) =>
      entry.quote === row.quote && entry.editableAnchors.includes(row.bodyFrom),
  )!;
  const left =
    run.editableAnchors.findLast((anchor) => anchor < row.bodyFrom) ??
    (run.from < row.bodyFrom ? run.from : null);
  const right =
    run.editableAnchors.find((anchor) => anchor > row.bodyFrom) ??
    (run.to > row.bodyFrom ? run.to : null);
  if (left === null && right === null)
    return removeInnermostPrefix(model, row, records, listModel);
  const prefix = row.ancestors.at(-1)!.prefix!;
  const outer = model.source.sliceString(row.line.from, prefix.from);
  const outerAncestors = row.ancestors.slice(0, -1);
  const outerBodyFrom = outerAncestors.reduce(
    (from, part) => Math.max(from, part.prefix?.to ?? from),
    row.line.from,
  );
  const continuation =
    quotePrefixText(model, { ...row, ancestors: outerAncestors }, listModel) +
    model.source.sliceString(outerBodyFrom, prefix.from);
  const from = left ?? model.source.lineAt(run.from).from;
  const to = right === null ? row.line.to : model.source.lineAt(right).from;
  const insert =
    left === null
      ? right === null
        ? outer
        : outer + "\n" + continuation + "\n"
      : right === null
        ? "\n" + outer + "\n" + outer
        : "\n" + outer + "\n" + outer + "\n" + outer + "\n";
  const caret = from + (left === null ? outer.length : 2 * (1 + outer.length));
  // Keep the caret's existing LF as the history mapping anchor in both directions.
  const offset = caret - from;
  const changes =
    row.line.to < to && insert[offset] === "\n"
      ? [
          { from, to: row.line.to, insert: insert.slice(0, offset) },
          { from: row.line.to + 1, to, insert: insert.slice(offset + 1) },
        ]
      : [{ from, to, insert }];
  if (left === null && outer.length) {
    changes[0] = {
      ...changes[0],
      from: changes[0].from + outer.length,
      insert: changes[0].insert.slice(outer.length),
    };
  }
  const mapped = ChangeSet.of(changes, model.source.length);
  const receiving = receiver(model, row, mapped, caret, listModel, from);
  const created = receiving.createdBodies;
  const consumed: number[] = [];
  const ownerFrom = model.quotes[row.quote].syntax.from;
  const nextLineFrom = right === null ? null : model.source.lineAt(right).from;
  const nextPrefix = model.quotes[row.quote].prefixes.find(
    (part) =>
      nextLineFrom !== null &&
      model.source.lineAt(part.from).from === nextLineFrom,
  );
  records.forEach((body, index) => {
    if (
      (from <= body.lineFrom && body.lineFrom < to) ||
      body.lineFrom === row.line.from
    )
      consumed.push(index);
    else if (
      nextLineFrom !== null &&
      body.ownerFrom === ownerFrom &&
      body.lineFrom >= nextLineFrom
    ) {
      consumed.push(index);
      created.push({
        ...body,
        lineFrom: mapped.mapPos(body.lineFrom, -1),
        bodyFrom: mapped.mapPos(body.bodyFrom, -1),
        ownerFrom: mapped.mapPos(nextPrefix!.from, -1),
      });
    }
  });
  return finishQuotePlan(
    changes,
    caret,
    created,
    consumed,
    receiving.outerParagraphAnchor,
    receiving.outerListBody,
  );
}

export function planQuoteEnter(
  model: QuoteModel,
  position: number,
  operation: "enter" | "shift-enter",
  createdBodies: readonly CreatedQuoteBody[] = [],
  listModel: ListModel | null = null,
  end = position,
): QuoteEditPlan | null {
  const row = quoteEditableRowAt(model, position, createdBodies);
  if (!row || end > row.line.to) return null;
  if (row.ancestors.some((part) => part.kind === "list") && !listModel)
    throw new Error("A quote with list ancestry requires its source ListModel");
  if (operation === "enter" && row.bodyFrom === row.line.to)
    return exitQuote(model, row, createdBodies, listModel);
  const prefix = quotePrefixText(model, row, listModel);
  const insert =
    operation === "enter" ? "\n" + prefix + "\n" + prefix : "\n" + prefix;
  const split = splitLeadingBodyTabs(
    model.source,
    row.bodyFrom,
    position,
    end,
    insert,
  );
  const caret = split?.caret ?? position + insert.length;
  const created: CreatedQuoteBody[] =
    end === row.line.to
      ? [
          {
            lineFrom: caret - prefix.length,
            bodyFrom: caret,
            ownerFrom: model.quotes[row.quote].syntax.from,
            kind: operation === "enter" ? "paragraph" : "soft",
          },
        ]
      : [];
  return finishQuotePlan(
    [split?.change ?? { from: position, to: end, insert }],
    caret,
    created,
  );
}

export function planQuoteEmptyBackspace(
  model: QuoteModel,
  position: number,
  createdBodies: readonly CreatedQuoteBody[] = [],
  listModel: ListModel | null = null,
): QuoteEditPlan | null {
  const row = quoteEditableRowAt(model, position, createdBodies);
  if (!row || row.bodyFrom !== row.line.to) return null;
  if (row.ancestors.some((part) => part.kind === "list") && !listModel)
    throw new Error("A quote with list ancestry requires its source ListModel");
  return removeInnermostPrefix(model, row, createdBodies, listModel);
}
