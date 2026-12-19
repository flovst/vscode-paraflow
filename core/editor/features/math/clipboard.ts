import {
  mathBodyAt,
  mathBodyLineText,
  mathBodyText,
  type MathSourceModel,
} from "../../../markdown/mathSource";
import type { MathSelection } from "./editPlan";

export function serializeMathSelection(
  model: MathSourceModel,
  selection: MathSelection,
): string | null {
  const from = Math.min(selection.anchor, selection.head);
  const to = Math.max(selection.anchor, selection.head);
  if (
    from === to &&
    model.expressions.some(
      (value) =>
        value.editable &&
        value.rows.length === 0 &&
        model.source.lineAt(value.opening.from).to === from,
    )
  )
    return "";
  const start = mathBodyAt(model, from);
  const end = mathBodyAt(model, to);
  if (!start || !end || start.expression !== end.expression) return null;
  const expression = start.expression;
  const value = model.expressions[expression];
  if (!value.editable) return null;
  if (from === to) return mathBodyText(model, expression) === "" ? "" : null;
  const parts: string[] = [];
  for (let index = start.row; index <= end.row; index += 1) {
    const row = value.rows[index];
    const offset = (position: number) =>
      position === row.partialTab?.from
        ? 0
        : position - row.body.from + (row.partialTab?.residualColumns ?? 0);
    const text = mathBodyLineText(model, expression, index);
    parts.push(
      text.slice(
        index === start.row ? offset(from) : 0,
        index === end.row ? offset(to) : text.length,
      ),
    );
  }
  return parts.join("\n");
}
