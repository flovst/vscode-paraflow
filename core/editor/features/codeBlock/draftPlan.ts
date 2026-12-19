import type { CodeDraft } from "./draft";
import { finishCodePlan, type CodeEditPlan } from "./editPlan";
import type { CodeBlockModel } from "./model";

export function planCodeDraftCommit(
  model: CodeBlockModel,
  draft: CodeDraft,
  operation: "enter" | "leave",
): CodeEditPlan | null {
  const index = model.blocks.findIndex(
    (block) =>
      block.opening?.mark.from === draft.mark.from &&
      block.opening.mark.to === draft.mark.to,
  );
  if (index < 0) return null;
  const block = model.blocks[index];
  const opening = block.opening!;
  const line = model.source.lineAt(opening.mark.from);
  const path = model.containerLine(index, line.number);
  if (
    path.length !== draft.path.length ||
    path.some(
      (part, index) =>
        part.kind !== draft.path[index].kind ||
        part.syntax.from !== draft.path[index].syntax.from,
    )
  )
    return null;
  const prefix = model.continuationPrefix(index, line.number);
  const fence = model.source.sliceString(opening.mark.from, opening.mark.to);
  const insert =
    operation === "enter"
      ? "\n" + prefix + "\n" + prefix + fence
      : "\n" + prefix + fence;
  return finishCodePlan(
    [{ from: opening.line.to, to: opening.line.to, insert }],
    operation === "enter"
      ? opening.line.to + 1 + prefix.length
      : opening.line.to,
  );
}
