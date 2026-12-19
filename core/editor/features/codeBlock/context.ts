import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { StateField, type EditorState, type Text } from "@codemirror/state";
import { externalSyntaxRanges, type MarkdownTree } from "../../markdownContext";
import type { CodeBlockModel } from "./model";
import { buildCodeBlockModel, codeBodyText } from "./sourceModel";
import { codeHighlightInSource, codeLiveEnabled } from "./state";

const codeModels = new WeakMap<Text, WeakMap<MarkdownTree, CodeBlockModel>>();

export function codeModelInTree(state: EditorState, tree: MarkdownTree) {
  let models = codeModels.get(state.doc);
  if (!models) codeModels.set(state.doc, (models = new WeakMap()));
  const cached = models.get(tree);
  if (cached) return cached;
  const model = buildCodeBlockModel(
    state.doc,
    tree,
    externalSyntaxRanges(state, tree),
  );
  models.set(tree, model);
  return model;
}

function buildContext(state: EditorState): CodeBlockModel | null {
  if (!state.facet(codeLiveEnabled) && !state.facet(codeHighlightInSource))
    return null;
  const tree = ensureSyntaxTree(state, state.doc.length, 50);
  return tree ? codeModelInTree(state, tree) : null;
}

export const codeContextState = StateField.define<CodeBlockModel | null>({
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

export function codeContext(state: EditorState): CodeBlockModel | null {
  return state.facet(codeLiveEnabled) ? codeHighlightContext(state) : null;
}

export function codeHighlightContext(
  state: EditorState,
): CodeBlockModel | null {
  return state.field(codeContextState, false) ?? null;
}

export function codeBlockTextAt(
  state: EditorState,
  position: number | null,
  blockFrom: number | undefined,
): string | undefined {
  if (position === null && blockFrom === undefined) return undefined;
  let model = codeHighlightContext(state);
  if (!model) {
    const tree = ensureSyntaxTree(state, state.doc.length, 50);
    if (!tree) return undefined;
    model = codeModelInTree(state, tree);
  }
  const block = model.blocks.findIndex(({ syntax }) =>
    blockFrom === undefined
      ? position !== null && syntax.from <= position && position <= syntax.to
      : syntax.from === blockFrom,
  );
  return block < 0 ? undefined : codeBodyText(model, block);
}
