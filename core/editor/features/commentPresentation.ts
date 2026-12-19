import { syntaxTree } from "@codemirror/language";
import { StateField, type EditorState } from "@codemirror/state";
import { Decoration, EditorView } from "@codemirror/view";
import { editorContentOptions } from "../contentOptions";
import {
  markdownComments,
  type MarkdownComment,
} from "../../markdown/comments";

const hidden = Decoration.mark({
  class: "paraflow-comment-hidden",
  attributes: { "aria-hidden": "true" },
});
const visible = Decoration.mark({ class: "paraflow-comment-visible" });
const hiddenLine = Decoration.line({ class: "paraflow-comment-line" });

function project(state: EditorState, ranges: readonly MarkdownComment[]) {
  const always = state.facet(editorContentOptions).commentDisplay === "always";
  return Decoration.set(
    ranges.flatMap(({ from, to }) => {
      if (
        always ||
        state.selection.ranges.some(
          (range) => range.from <= to && range.to >= from,
        )
      )
        return [visible.range(from, to)];

      const lines = [hidden.range(from, to)];
      for (
        let number = state.doc.lineAt(from).number;
        number <= state.doc.lineAt(to).number;
        number++
      ) {
        const line = state.doc.line(number);
        if (
          !state.sliceDoc(line.from, Math.max(from, line.from)).trim() &&
          !state.sliceDoc(Math.min(to, line.to), line.to).trim()
        )
          lines.push(hiddenLine.range(line.from));
      }
      return lines;
    }),
    true,
  );
}

const comments = StateField.define({
  create(state) {
    const ranges = markdownComments(state.doc, syntaxTree(state));
    return { ranges, decorations: project(state, ranges) };
  },
  update(previous, transaction) {
    const { state, startState } = transaction;
    const tree = syntaxTree(state);
    if (transaction.docChanged || syntaxTree(startState) !== tree) {
      const ranges = markdownComments(state.doc, tree);
      return { ranges, decorations: project(state, ranges) };
    }
    return transaction.selection !== undefined ||
      startState.facet(editorContentOptions).commentDisplay !==
        state.facet(editorContentOptions).commentDisplay
      ? {
          ranges: previous.ranges,
          decorations: project(state, previous.ranges),
        }
      : previous;
  },
  provide: (field) =>
    EditorView.decorations.from(field, (value) => value.decorations),
});

export const commentPresentation = [
  comments,
  EditorView.baseTheme({
    ".paraflow-comment-hidden": { display: "none" },
    ".paraflow-comment-visible": {
      color: "var(--paraflow-muted, GrayText)",
    },
    ".cm-line.paraflow-comment-line": {
      height: "0",
      minHeight: "0",
      paddingBlock: "0",
      lineHeight: "0",
      overflow: "hidden",
    },
  }),
];
