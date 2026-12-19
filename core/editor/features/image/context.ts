import { ensureSyntaxTree } from "@codemirror/language";
import type { EditorState, Text } from "@codemirror/state";
import type { Tree } from "@lezer/common";
import { buildImageSourceIndex, type ImageSourceIndex } from "./sourceModel";

const indices = new WeakMap<Text, WeakMap<Tree, ImageSourceIndex>>();

export function imageContext(state: EditorState): ImageSourceIndex | null {
  const tree = ensureSyntaxTree(state, state.doc.length, 50);
  if (!tree) return null;
  let trees = indices.get(state.doc);
  if (!trees) indices.set(state.doc, (trees = new WeakMap()));
  let index = trees.get(tree);
  if (!index) {
    index = buildImageSourceIndex(state.doc, tree);
    trees.set(tree, index);
  }
  return index;
}
