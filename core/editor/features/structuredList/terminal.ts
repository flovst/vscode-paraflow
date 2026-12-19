import { isolateHistory } from "@codemirror/commands";
import {
  EditorSelection,
  Transaction,
  type TransactionSpec,
} from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  ordinaryInlineBodyAllowsCaret,
  planParagraphEnter,
} from "../paragraph";
import { listBodyRowAt, listContext } from "./context";
import { listNavigationComposing } from "./navigation";

/** ArrowDown from the final visual body row creates one ordinary EOF landing. */
export function planTerminalArrowDown(
  view: EditorView,
): TransactionSpec | null {
  const state = view.state;
  if (
    state.readOnly ||
    !state.facet(EditorView.editable) ||
    view.composing ||
    view.compositionStarted ||
    listNavigationComposing(state) ||
    state.selection.ranges.length !== 1 ||
    !state.selection.main.empty
  )
    return null;
  const context = listContext(state);
  if (!context) return null;
  const range = state.selection.main;
  const line = state.doc.lineAt(range.head);
  if (line.to !== state.doc.length) return null;
  const row = listBodyRowAt(context, range.head);
  const body = row ? state.sliceDoc(row.body.from, row.body.to) : line.text;
  if (
    !body.replace(/\u200b/g, "").trim() ||
    (row && range.head < row.body.from)
  )
    return null;
  // Reuse paragraph admission, including its inline owners; its insertion plan
  // is only a probe, since this operation appends at EOF from any visual column.
  if (!row && !planParagraphEnter(state, "shift-enter")) return null;
  if (row) {
    let scope = null;
    for (const side of [-1, 1] as const) {
      if (
        (side < 0 && range.head === row.body.from) ||
        (side > 0 && range.head === state.doc.length)
      )
        continue;
      let node = context.tree.resolveInner(range.head, side);
      while (node.parent && node.type.isAnonymous) node = node.parent;
      if (node.name !== "Paragraph" && node.name !== "Task") return null;
      scope = node;
    }
    if (
      !scope ||
      !ordinaryInlineBodyAllowsCaret(state, context.tree, scope, range.head)
    )
      return null;
  }
  if (view.moveToLineBoundary(range, true, true).head !== state.doc.length)
    return null;
  return {
    changes: { from: state.doc.length, insert: "\n" },
    selection: EditorSelection.create([
      EditorSelection.cursor(state.doc.length + 1, 1),
    ]),
    annotations: [Transaction.userEvent.of("input"), isolateHistory.of("full")],
    scrollIntoView: true,
  };
}
