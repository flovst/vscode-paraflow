import { ensureSyntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import type { FootnoteSourceIndex } from "../../../markdown/footnoteSource";
import { markdownFootnoteIndex } from "../../markdownContext";

export function footnoteContext(
  state: EditorState,
): FootnoteSourceIndex | null {
  const tree = ensureSyntaxTree(state, state.doc.length, 50);
  return tree ? markdownFootnoteIndex(state, tree) : null;
}
