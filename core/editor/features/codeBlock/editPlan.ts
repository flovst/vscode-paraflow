import type { CreatedListBody } from "../structuredList/editPlan";
import type { CreatedQuoteBody } from "../quote/editPlan";

export interface CodeSelection {
  readonly anchor: number;
  readonly head: number;
}

export interface CodeChange {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

export interface CodeEditPlan {
  readonly changes: readonly CodeChange[];
  readonly selection: CodeSelection;
  readonly outerParagraphAnchor: number | null;
  readonly outerListBody: CreatedListBody | null;
  readonly outerQuoteBody: CreatedQuoteBody | null;
}

export function finishCodePlan(
  changes: readonly CodeChange[],
  caret: number,
  outerParagraphAnchor: number | null = null,
  outerListBody: CreatedListBody | null = null,
  outerQuoteBody: CreatedQuoteBody | null = null,
): CodeEditPlan {
  const sorted = [...changes].sort((left, right) => left.from - right.from);
  for (let index = 1; index < sorted.length; index += 1)
    if (sorted[index - 1].to > sorted[index].from)
      throw new RangeError("Code plan changes overlap");
  return {
    changes: sorted,
    selection: { anchor: caret, head: caret },
    outerParagraphAnchor,
    outerListBody,
    outerQuoteBody,
  };
}
