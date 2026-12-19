import type { CreatedListBody } from "../structuredList/editPlan";
import type { CreatedQuoteBody } from "../quote/editPlan";

export interface MathSelection {
  readonly anchor: number;
  readonly head: number;
}

export interface MathChange {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

export interface MathEditPlan {
  readonly changes: readonly MathChange[];
  readonly selection: MathSelection;
  readonly outerParagraphAnchor: number | null;
  readonly outerListBody: CreatedListBody | null;
  readonly outerQuoteBody: CreatedQuoteBody | null;
}

export function finishMathPlan(
  changes: readonly MathChange[],
  caret: number,
  outerParagraphAnchor: number | null = null,
  outerListBody: CreatedListBody | null = null,
  outerQuoteBody: CreatedQuoteBody | null = null,
): MathEditPlan {
  const sorted = [...changes].sort((left, right) => left.from - right.from);
  for (let index = 1; index < sorted.length; index += 1)
    if (sorted[index - 1].to > sorted[index].from)
      throw new RangeError("Math plan changes overlap");
  return {
    changes: sorted,
    selection: { anchor: caret, head: caret },
    outerParagraphAnchor,
    outerListBody,
    outerQuoteBody,
  };
}
