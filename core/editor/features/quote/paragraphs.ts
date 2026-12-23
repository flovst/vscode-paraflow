import {
  partitionParagraphRun,
  type ParagraphRun,
} from "../../../markdown/paragraphRuns";
import type { CreatedQuoteBody } from "./editPlan";
import type { QuoteBodyRow, QuoteModel } from "./model";

export interface QuoteParagraphRun extends ParagraphRun {
  readonly quote: number;
  /** Ordinal LF boundaries mapped to actual body/line-end source coordinates. */
  readonly slots: readonly number[];
}

export function quoteParagraphRuns(
  model: QuoteModel,
  explicitBodies: readonly CreatedQuoteBody[] = [],
): readonly QuoteParagraphRun[] {
  const runs: QuoteParagraphRun[] = [];
  const rows = model.rows;
  // List paragraphs have their own editor. Their edges still delimit the
  // surrounding quote's empty lines, just as nested blockquotes do.
  const listStarts = new Map<number, number>();
  const listEnds = new Set<number>();
  for (const leaf of model.opaque) {
    if (leaf.kind !== "ListBody" && leaf.kind !== "Task") continue;
    listStarts.set(leaf.owned.from, leaf.syntax.from);
    listEnds.add(leaf.owned.to);
  }
  const adjacent = (left: QuoteBodyRow, right: QuoteBodyRow): boolean =>
    left.quote === right.quote && left.line.to + 1 === right.line.from;
  for (let index = 0; index < rows.length; index += 1) {
    const first = rows[index];
    if (first.bodyFrom !== first.line.to) continue;
    let end = index;
    while (
      end + 1 < rows.length &&
      rows[end + 1].bodyFrom === rows[end + 1].line.to &&
      adjacent(rows[end], rows[end + 1])
    )
      end += 1;
    const beforeRow =
      index > 0 && adjacent(rows[index - 1], first) ? rows[index - 1] : null;
    const afterRow =
      end + 1 < rows.length && adjacent(rows[end], rows[end + 1])
        ? rows[end + 1]
        : null;
    const beforeChild = model.quotes.find(
      (quote) =>
        quote.parent === first.quote &&
        model.source.lineAt(quote.syntax.to).to + 1 === first.line.from,
    );
    const afterChild = model.quotes.find(
      (quote) =>
        quote.parent === first.quote &&
        rows[end].line.to + 1 === model.source.lineAt(quote.syntax.from).from,
    );
    const before =
      beforeRow?.line.to ??
      (beforeChild ? model.source.lineAt(beforeChild.syntax.to).to :
        listEnds.has(first.line.from - 1) ? first.line.from - 1 : null);
    const after = afterRow?.bodyFrom ?? afterChild?.syntax.from ??
      listStarts.get(rows[end].line.to + 1) ?? null;
    const slots = [
      ...(before !== null ? [before] : []),
      ...rows.slice(index, end + 1).map((row) => row.bodyFrom),
      ...(after !== null ? [after] : []),
    ];
    const kind =
      before !== null
        ? after !== null
          ? "middle"
          : "trailing"
        : after !== null
          ? "leading"
          : "document";
    const ownerFrom = model.quotes[first.quote].syntax.from;
    const explicitAnchors = explicitBodies
      .filter(
        (body) => body.ownerFrom === ownerFrom && slots.includes(body.bodyFrom),
      )
      .map((body) => slots.indexOf(body.bodyFrom));
    const partition = partitionParagraphRun({
      kind,
      from: 0,
      to: slots.length - 1,
      explicitAnchors,
    })!;
    runs.push({
      quote: first.quote,
      kind,
      slots,
      from: slots[partition.from],
      to: slots[partition.to],
      editableAnchors: partition.editableAnchors.map(
        (ordinal) => slots[ordinal],
      ),
      gaps: partition.gaps.map((gap) => ({
        from: slots[gap.from],
        to: slots[gap.to],
      })),
      rows: partition.rows.map((row) => ({
        position: slots[row.position],
        kind: row.kind,
      })),
    });
    index = end;
  }
  return runs;
}

export function quoteEditableRowAt(
  model: QuoteModel,
  position: number,
  explicitBodies: readonly CreatedQuoteBody[] = [],
): QuoteBodyRow | null {
  const row = model.rows.find(
    (entry) => entry.bodyFrom <= position && position <= entry.line.to,
  );
  if (!row) return null;
  if (row.bodyFrom !== row.line.to) return row;
  return quoteParagraphRuns(model, explicitBodies).some(
    (run) => run.quote === row.quote && run.editableAnchors.includes(position),
  )
    ? row
    : null;
}
