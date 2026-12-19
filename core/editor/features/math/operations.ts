import { findClusterBreak } from "@codemirror/state";
import {
  mathBodyAt,
  mathPartialTabExpansion,
  type MathSourceModel,
} from "../../../markdown/mathSource";
import type { MathEditPlan, MathSelection } from "./editPlan";
import { finishMathPlan } from "./editPlan";

export function planMathReplace(
  model: MathSourceModel,
  expression: number,
  selection: MathSelection,
  text: string,
): MathEditPlan | null {
  const value = model.expressions[expression];
  if (!value.editable) return null;
  const low = Math.min(selection.anchor, selection.head);
  const high = Math.max(selection.anchor, selection.head);
  if (value.rows.length === 0) {
    if (low !== high) return null;
    if (!text) return finishMathPlan([], selection.head);
    const line = model.source.lineAt(value.opening.from);
    const prefix = model.continuationPrefix(expression, line.number);
    const insert = "\n" + prefix + text.replace(/\n/g, "\n" + prefix);
    return finishMathPlan(
      [{ from: line.to, to: line.to, insert }],
      line.to + insert.length,
    );
  }
  const start = mathBodyAt(model, low);
  const end = mathBodyAt(model, high);
  if (start?.expression !== expression || end?.expression !== expression)
    return null;
  if (low === high && !text) return finishMathPlan([], low);
  const row = value.rows[start.row];
  const last = value.rows[end.row];
  const prefix = model.continuationPrefix(expression, row.lineNumber);
  let to = high;
  let before = "";
  let after = "";
  if (row.partialTab?.from === low) {
    const expansion = mathPartialTabExpansion(model, expression, start.row)!;
    before = expansion.insert.slice(0, expansion.bodyOffset);
  }
  if (last.partialTab?.from === high) {
    to += 1;
    after = " ".repeat(last.partialTab.residualColumns);
  }
  const payload = text.replace(/\n/g, "\n" + prefix);
  return finishMathPlan(
    [{ from: low, to, insert: before + payload + after }],
    low + before.length + payload.length,
  );
}

export function planMathEnter(
  model: MathSourceModel,
  expression: number,
  selection: MathSelection,
): MathEditPlan | null {
  const value = model.expressions[expression];
  if (!value.editable || !value.display) return null;
  if (value.rows.length !== 0)
    return planMathReplace(model, expression, selection, "\n");
  if (selection.anchor !== selection.head) return null;
  const line = model.source.lineAt(value.opening.from);
  const insert = "\n" + model.continuationPrefix(expression, line.number);
  return finishMathPlan(
    [{ from: line.to, to: line.to, insert }],
    line.to + insert.length,
  );
}

export function planMathDelete(
  model: MathSourceModel,
  expression: number,
  selection: MathSelection,
  forward: boolean,
): MathEditPlan | null {
  const value = model.expressions[expression];
  if (!value.editable) return null;
  if (selection.anchor !== selection.head)
    return planMathReplace(model, expression, selection, "");
  const position = selection.head;
  if (value.rows.length === 0) return finishMathPlan([], position);
  const at = mathBodyAt(model, position);
  if (at?.expression !== expression) return null;
  const row = value.rows[at.row];
  const leading = row.partialTab?.from ?? row.body.from;
  if (!forward && position === leading) {
    if (at.row === 0) return finishMathPlan([], position);
    return planMathReplace(
      model,
      expression,
      { anchor: value.rows[at.row - 1].body.to, head: position },
      "",
    );
  }
  if (forward && position === row.body.to) {
    const next = value.rows[at.row + 1];
    return next
      ? planMathReplace(
          model,
          expression,
          { anchor: position, head: next.partialTab?.from ?? next.body.from },
          "",
        )
      : finishMathPlan([], position);
  }
  if (
    row.partialTab &&
    ((!forward && position === row.body.from) ||
      (forward && position === leading))
  ) {
    const expansion = mathPartialTabExpansion(model, expression, at.row)!;
    const insert = expansion.insert.slice(0, -1);
    return finishMathPlan(
      [{ from: expansion.from, to: expansion.to, insert }],
      expansion.from + (forward ? expansion.bodyOffset : insert.length),
    );
  }
  const text = model.source.sliceString(row.body.from, row.body.to);
  const other =
    row.body.from + findClusterBreak(text, position - row.body.from, forward);
  return planMathReplace(
    model,
    expression,
    { anchor: position, head: other },
    "",
  );
}
