import { ensureSyntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { calloutSourceIndex, type CalloutSourceIndex } from "./sourceModel";

export function calloutContext(state: EditorState): CalloutSourceIndex | null {
  const tree = ensureSyntaxTree(state, state.doc.length, 50);
  if (!tree) return null;
  return calloutSourceIndex(state.doc, tree);
}
