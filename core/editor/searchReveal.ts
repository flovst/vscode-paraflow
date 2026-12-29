import { StateField, type EditorState } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";

export interface SearchRange {
  from: number;
  to: number;
}

// A source search can select text inside an atomic block widget. Reveal that
// block until the next edit/selection so CM can paint the exact source match.
export const editorSearchReveal = StateField.define<(SearchRange & { host: boolean }) | null>({
  create: () => null,
  update(value, tr) {
    if (tr.isUserEvent("select.search")) {
      const range = tr.newSelection.main;
      return range.empty ? null : { from: range.from, to: range.to, host: tr.isUserEvent("select.search.host") };
    }
    return tr.docChanged || tr.selection ? null : value;
  },
  provide: field => EditorView.decorations.from(field, match => match?.host
    ? Decoration.set([Decoration.mark({ class: "paraflow-source-hit" }).range(match.from, match.to)])
    : Decoration.none),
});

// A replacement hides the source beneath it, even when the selection is exact.
// Keep the cached projection intact and expose only replacements that cover the hit.
export function revealSearchMatch(state: EditorState, decorations: DecorationSet): DecorationSet {
  const hit = state.field(editorSearchReveal, false);
  if (!hit) return decorations;
  return decorations.update({
    filterFrom: hit.from,
    filterTo: hit.to,
    filter: (from, to, value) => !value.point || from === to || to <= hit.from || from >= hit.to,
  });
}

export function searchableDecorations<T>(field: StateField<T>, read: (value: T) => DecorationSet) {
  return [
    editorSearchReveal,
    EditorView.decorations.compute([field, editorSearchReveal], state =>
      revealSearchMatch(state, read(state.field(field)))),
  ];
}
