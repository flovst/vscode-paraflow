import type { CodeBlockModel } from "./model";
import type { CodeSelection } from "./editPlan";
import { codeBodyAt, codeBodyLineText } from "./sourceModel";

export function serializeCodeSelection(
  model: CodeBlockModel,
  selection: CodeSelection,
): string | null {
  const from = Math.min(selection.anchor, selection.head);
  const to = Math.max(selection.anchor, selection.head);
  if (
    from === to &&
    model.blocks.some(
      (block) => block.rows.length === 0 && block.opening?.line.to === from,
    )
  )
    return "";
  const start = codeBodyAt(model, from);
  const end = codeBodyAt(model, to);
  if (!start || !end || start.block !== end.block) return null;
  const rows = model.blocks[start.block].rows;
  const parts: string[] = [];
  for (let index = start.row; index <= end.row; index += 1) {
    const row = rows[index];
    const offset = (position: number) =>
      position === row.partialTab?.from
        ? 0
        : position - row.body.from + (row.partialTab?.residualColumns ?? 0);
    const text = codeBodyLineText(model, start.block, index);
    parts.push(
      text.slice(
        index === start.row ? offset(from) : 0,
        index === end.row ? offset(to) : text.length,
      ),
    );
  }
  return parts.join("\n");
}
