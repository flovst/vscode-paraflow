import {
  joinListContainerPrefix,
  type CreatedListBody,
} from "../structuredList/editPlan";
import type { ListModel } from "../structuredList/model";
import { markdownColumns } from "../structuredList/prefix";
import type { QuoteBodyRow, QuoteModel, QuoteSourceRange } from "./model";

export interface QuoteChange extends QuoteSourceRange {
  readonly insert: string;
}

export interface QuoteSelection {
  readonly anchor: number;
  readonly head: number;
}

export interface CreatedQuoteBody {
  readonly lineFrom: number;
  readonly bodyFrom: number;
  readonly ownerFrom: number;
  readonly kind: "paragraph" | "soft";
}

export interface QuoteEditPlan {
  readonly changes: readonly QuoteChange[];
  readonly selection: QuoteSelection;
  readonly consumedBodies: readonly number[];
  readonly createdBodies: readonly CreatedQuoteBody[];
  readonly outerParagraphAnchor: number | null;
  readonly outerListBody: CreatedListBody | null;
}

export function finishQuotePlan(
  changes: readonly QuoteChange[],
  caret: number,
  createdBodies: readonly CreatedQuoteBody[] = [],
  consumedBodies: readonly number[] = [],
  outerParagraphAnchor: number | null = null,
  outerListBody: CreatedListBody | null = null,
): QuoteEditPlan {
  return {
    changes,
    selection: { anchor: caret, head: caret },
    consumedBodies,
    createdBodies,
    outerParagraphAnchor,
    outerListBody,
  };
}

/** Missing lazy prefixes come from that same semantic owner's initial source marker. */
export function quotePrefixText(
  model: QuoteModel,
  row: QuoteBodyRow,
  listModel: ListModel | null = null,
): string {
  if (row.ancestors.some((part) => part.kind === "list") && !listModel)
    throw new Error("A quote with list ancestry requires its source ListModel");
  let origin = row.line.from;
  let text = "";
  for (const [ancestorIndex, ancestor] of row.ancestors.entries()) {
    if (ancestor.kind === "list") {
      const itemIndex = listModel!.items.findIndex(
        (item) => item.syntax.from === ancestor.syntax.from,
      );
      const item = listModel!.items[itemIndex];
      const initial = listModel!.containerLine(itemIndex, item.lineNumber);
      const before = initial.ancestors.reduce(
        (from, part) => Math.max(from, part.prefix?.to ?? from),
        initial.line.from,
      );
      text = joinListContainerPrefix(
        text,
        " ".repeat(
          markdownColumns(
            model.source.sliceString(initial.line.from, initial.origin),
          ) +
            item.syntaxIndentColumns -
            markdownColumns(
              model.source.sliceString(initial.line.from, before),
            ),
        ),
      );
    } else if (ancestor.prefix) {
      text += model.source.sliceString(origin, ancestor.prefix.to);
    } else {
      const quote = model.quotes.find(
        (entry) => entry.syntax.from === ancestor.syntax.from,
      )!;
      const prefix = quote.prefixes[0];
      const line = model.source.lineAt(prefix.from);
      let before = line.from;
      for (const part of row.ancestors.slice(0, ancestorIndex)) {
        if (part.kind === "quote") {
          const owner = model.quotes.find(
            (entry) => entry.syntax.from === part.syntax.from,
          )!;
          const actual = owner.prefixes.find(
            (entry) => line.from <= entry.from && entry.to <= line.to,
          );
          if (actual) before = actual.to;
        } else {
          const index = listModel!.items.findIndex(
            (entry) => entry.syntax.from === part.syntax.from,
          );
          const item = listModel!.items[index];
          if (line.number === item.lineNumber) before = item.prefix.full.to;
          else {
            const origin = listModel!.containerLine(index, line.number).origin;
            let column = markdownColumns(
              model.source.sliceString(line.from, origin),
            );
            const targetColumn = column + item.syntaxIndentColumns;
            let end = origin;
            while (
              end < line.to &&
              column < targetColumn &&
              /[ \t]/.test(model.source.sliceString(end, end + 1))
            ) {
              column +=
                model.source.sliceString(end, end + 1) === "\t"
                  ? 4 - (column % 4)
                  : 1;
              end += 1;
            }
            before = end;
          }
        }
      }
      text += model.source.sliceString(before, prefix.to);
    }
    if (ancestor.prefix) origin = ancestor.prefix.to;
  }
  return text;
}
