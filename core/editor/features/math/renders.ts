import type { EditorState } from "@codemirror/state";
import { firstMathEndingAtOrAfter, mathBodyText, type MathSourceModel } from "../../../markdown/mathSource";
import { renderMathSequence, type MathPreferences, type MathSequence } from "../../../markdown/mathSequence";
import { editorBlockDisplay } from "../../blockDisplay";

export type MathRender = MathSequence["values"][number];

const cache = new WeakMap<MathSourceModel, {
  preferences: MathPreferences;
  sequence: MathSequence;
}>();

export function reuseMathRenders(previous: MathSourceModel, model: MathSourceModel) {
  const rendered = cache.get(previous);
  if (rendered) cache.set(model, rendered);
}

export function mathRenders(
  state: EditorState,
  model: MathSourceModel,
  previous?: MathSourceModel | null,
): readonly MathRender[] {
  const preferences = state.facet(editorBlockDisplay).math;
  const cached = cache.get(model);
  if (cached && cached.preferences === preferences) return cached.sequence.values;
  const sequence = renderMathSequence(
    model.expressions.map((expression, index) => ({
      source: mathBodyText(model, index),
      display: expression.display,
    })),
    preferences,
    previous ? cache.get(previous)?.sequence : undefined,
  );
  cache.set(model, { preferences, sequence });
  return sequence.values;
}

// Unchanged cell text may depend on an earlier macro or a later label.
export function rangeSignature(state: EditorState, model: MathSourceModel, from: number, to: number) {
  let signature = "";
  for (let i = firstMathEndingAtOrAfter(model, from); i < model.expressions.length; i++) {
    const { syntax } = model.expressions[i];
    if (syntax.from >= to) break;
    if (syntax.from < from || syntax.to > to) continue;
    const { html, numberBefore } = mathRenders(state, model)[i];
    signature += numberBefore + ":" + html;
  }
  return signature;
}
