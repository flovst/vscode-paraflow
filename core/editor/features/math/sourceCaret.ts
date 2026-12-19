import { EditorSelection, type SelectionRange } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

export function mathSourceCaretAt(
  view: EditorView,
  x: number,
  y: number,
): SelectionRange | null {
  const document = view.dom.ownerDocument!;
  const source = document
    .elementFromPoint(x, y)
    ?.closest(".paraflow-math-source-row .paraflow-math-source-text");
  if (!source || !view.contentDOM.contains(source)) return null;
  const caret = document.caretPositionFromPoint(x, y);
  if (!caret?.offsetNode || !source.contains(caret.offsetNode)) return null;
  const head = view.posAtDOM(caret.offsetNode, caret.offset);
  const after = view.coordsAtPos(head, 1);
  const assoc = after && after.top <= y && y <= after.bottom ? 1 : -1;
  return EditorSelection.cursor(head, assoc);
}
