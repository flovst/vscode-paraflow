import { isolateHistory } from "@codemirror/commands";
import { ensureSyntaxTree } from "@codemirror/language";
import {
  EditorSelection,
  EditorState,
  Prec,
  Text,
  Transaction,
  type Extension,
  type TransactionSpec,
} from "@codemirror/state";
import { keymap, type EditorView } from "@codemirror/view";

import { externalSyntaxOwnsCaret } from "../../markdownContext";
import { setHistorySelection } from "../../interaction/historySelection";
import { rawHtmlOwnsCaret } from "../paragraph";
import { createHeadingProjectionExtension } from "./projection";
export { createHeadingStateExtension } from "./projection";

export type HeadingEnterOperation = "enter" | "shift-enter";

// Adapted from ParaFlow planHeadingEnter and its 0BSD HDG-ENTER contract.
// Admission and transactions belong to ParaFlow's standard CM6 editor.
export function planHeadingEnter(
  state: EditorState,
  _operation: HeadingEnterOperation,
): TransactionSpec | null {
  if (
    state.readOnly ||
    state.selection.ranges.length !== 1 ||
    !state.selection.main.empty
  )
    return null;
  const position = state.selection.main.head;
  const line = state.doc.lineAt(position);
  const tree = ensureSyntaxTree(
    state,
    state.doc.line(Math.min(line.number + 1, state.doc.lines)).to,
    50,
  );
  if (
    !tree ||
    externalSyntaxOwnsCaret(state, tree, position) ||
    rawHtmlOwnsCaret(state, tree, position)
  )
    return null;
  let heading = tree.resolveInner(position, position === line.from ? 1 : -1);
  while (heading.parent && heading.parent.name !== "Document")
    heading = heading.parent;
  if (heading.parent?.name !== "Document") return null;

  let contentFrom: number;
  let contentTo: number;
  let middle: string[];
  let endFrom = position;
  const firstLine = state.doc.lineAt(heading.from);
  if (/^ATXHeading[1-6]$/.test(heading.name)) {
    const prefix = /^ {0,3}#{1,6}[ \t]+/.exec(firstLine.text);
    if (!prefix || /[ \t]+#+[ \t]*$/.test(firstLine.text)) return null;
    contentFrom = firstLine.from + prefix[0].length;
    contentTo = firstLine.to;
    middle = ["", "", prefix[0]];
  } else if (/^SetextHeading[12]$/.test(heading.name)) {
    const underline = state.doc.lineAt(heading.to);
    if (underline.number !== firstLine.number + 1) return null;
    contentFrom = heading.from;
    contentTo = firstLine.to;
    middle = [
      "",
      underline.text,
      "",
      state.doc.sliceString(firstLine.from, contentFrom),
    ];
    endFrom = heading.to;
  } else return null;
  if (
    position < contentFrom ||
    position > contentTo ||
    contentFrom === contentTo
  )
    return null;

  const atStart = position === contentFrom;
  const atEnd = position === contentTo;
  const from = atStart ? firstLine.from : atEnd ? endFrom : position;
  const breaks = Text.of(["", "", ""]);
  const insert = atEnd || atStart ? breaks : Text.of(middle);
  const selection = EditorSelection.create([
    EditorSelection.cursor((atStart ? position : from) + insert.length),
  ]);
  return {
    changes: { from, insert },
    selection,
    effects: setHistorySelection.of(selection),
    annotations: [Transaction.userEvent.of("input"), isolateHistory.of("full")],
    scrollIntoView: true,
  };
}

export function runHeadingEnter(
  view: EditorView,
  operation: HeadingEnterOperation,
): boolean {
  if (view.compositionStarted || view.composing) return false;
  const plan = planHeadingEnter(view.state, operation);
  if (!plan) return false;
  view.dispatch(plan);
  return true;
}

export function createHeadingEditingExtension(): Extension {
  return [
    createHeadingProjectionExtension(),
    Prec.highest(
      keymap.of([
        { key: "Enter", run: (view) => runHeadingEnter(view, "enter") },
        {
          key: "Shift-Enter",
          run: (view) => runHeadingEnter(view, "shift-enter"),
        },
      ]),
    ),
  ];
}
