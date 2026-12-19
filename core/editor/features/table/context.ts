import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { StateField, type EditorState } from "@codemirror/state";
import type { Tree } from "@lezer/common";
import { externalSyntaxRanges } from "../../markdownContext";
import {
  buildMarkdownTableModel,
  type MarkdownTableModel,
} from "./sourceModel";

interface MarkdownTableContext extends MarkdownTableModel {
  // Table projections must use the model's tree before parsing is published.
  readonly tree: Tree;
}

function buildContext(state: EditorState): MarkdownTableContext | null {
  const tree = ensureSyntaxTree(state, state.doc.length, 50);
  return tree
    ? {
        ...buildMarkdownTableModel(
          state.doc,
          tree,
          externalSyntaxRanges(state, tree),
        ),
        tree,
      }
    : null;
}

export const tableContextState = StateField.define<MarkdownTableContext | null>(
  {
    create: buildContext,
    update(value, transaction) {
      return !value ||
        transaction.docChanged ||
        transaction.reconfigured ||
        syntaxTree(transaction.startState) !== syntaxTree(transaction.state)
        ? buildContext(transaction.state)
        : value;
    },
  },
);

export function tableContext(state: EditorState): MarkdownTableContext | null {
  return state.field(tableContextState, false) ?? null;
}
