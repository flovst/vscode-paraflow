import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { StateField, type EditorState } from "@codemirror/state";
import type { MathSourceModel } from "../../../markdown/mathSource";
import { markdownMathModel } from "../../markdownContext";
import { mathLiveEnabled } from "./state";

function buildContext(state: EditorState): MathSourceModel | null {
  if (!state.facet(mathLiveEnabled)) return null;
  const tree = ensureSyntaxTree(state, state.doc.length, 50);
  return tree ? markdownMathModel(state, tree) : null;
}

export const mathContextState = StateField.define<MathSourceModel | null>({
  create: buildContext,
  update(value, transaction) {
    return !value ||
      transaction.docChanged ||
      transaction.reconfigured ||
      syntaxTree(transaction.startState) !== syntaxTree(transaction.state)
      ? buildContext(transaction.state)
      : value;
  },
});

export function mathContext(state: EditorState): MathSourceModel | null {
  return state.field(mathContextState, false) ?? null;
}
