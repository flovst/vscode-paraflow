import type { Text } from "@codemirror/state";
import type { MathRange } from "../../../markdown/mathSource";
import type { MathEditPlan } from "./editPlan";
import { finishMathPlan } from "./editPlan";

export function planMathDraftCommit(
  source: Text,
  mark: MathRange,
  prefix: string,
): MathEditPlan {
  const line = source.lineAt(mark.from);
  const insert = "\n" + prefix + "\n" + prefix + "$$";
  return finishMathPlan(
    [{ from: line.to, to: line.to, insert }],
    line.to + 1 + prefix.length,
  );
}
