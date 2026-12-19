import { isolateHistory } from "@codemirror/commands";
import {
  EditorSelection,
  findClusterBreak,
  Prec,
  type Extension,
} from "@codemirror/state";
import { keymap, type EditorView } from "@codemirror/view";

function canEditSource(view: EditorView): boolean {
  return !view.state.readOnly && !view.composing && !view.compositionStarted;
}

function insertSourceTab(view: EditorView): boolean {
  if (!canEditSource(view)) return false;
  view.dispatch(view.state.replaceSelection("\t"), {
    userEvent: "input",
    annotations: isolateHistory.of("full"),
    scrollIntoView: true,
  });
  return true;
}

function enterSourceWhitespace(view: EditorView): boolean {
  const { state } = view;
  if (
    !canEditSource(view) ||
    state.selection.ranges.some(
      (range) =>
        !range.empty || !/^[ \t]*$/.test(state.doc.lineAt(range.head).text),
    )
  )
    return false;
  view.dispatch(
    state.changeByRange((range) => {
      const line = state.doc.lineAt(range.head);
      const insert = state.toText(
        state.lineBreak + (range.head === line.to ? line.text : ""),
      );
      return {
        changes: { from: range.head, insert },
        range: EditorSelection.cursor(range.head + insert.length),
      };
    }),
    {
      userEvent: "input",
      annotations: isolateHistory.of("full"),
      scrollIntoView: true,
    },
  );
  return true;
}

function deleteSourceBackward(view: EditorView): boolean {
  if (!canEditSource(view)) return false;
  const { state } = view;
  if (state.selection.ranges.every((range) => range.to === 0)) return true;
  view.dispatch(
    state.changeByRange((range) => {
      let from = range.from;
      if (range.empty && from > 0) {
        const line = state.doc.lineAt(from);
        from =
          from === line.from
            ? from - 1
            : line.from + findClusterBreak(line.text, from - line.from, false);
      }
      return {
        changes: { from, to: range.to },
        range: EditorSelection.cursor(from),
      };
    }),
    {
      userEvent: "delete.backward",
      annotations: isolateHistory.of("full"),
      scrollIntoView: true,
    },
  );
  return true;
}

export const sourceKeyboard: Extension = Prec.highest(
  keymap.of([
    { key: "Tab", run: insertSourceTab },
    { key: "Enter", run: enterSourceWhitespace },
    { key: "Backspace", run: deleteSourceBackward },
  ]),
);
