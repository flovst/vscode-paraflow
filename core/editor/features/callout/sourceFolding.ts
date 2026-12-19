import {
  codeFolding,
  foldEffect,
  foldedRanges,
  syntaxTree,
  unfoldEffect,
} from "@codemirror/language";
import {
  EditorSelection,
  EditorState,
  Prec,
  Transaction,
  type SelectionRange,
  type StateEffect,
} from "@codemirror/state";
import { EditorView, GutterMarker, gutter } from "@codemirror/view";
import { calloutContext } from "./context";
import { calloutFoldRange } from "./folding";
import {
  calloutSourceIndex,
  type CalloutRange,
  type CalloutSourceIndex,
} from "./sourceModel";

function hidesSelectionEndpoint(
  { from, to }: CalloutRange,
  { anchor, head }: SelectionRange,
): boolean {
  return (from < anchor && anchor <= to) || (from < head && head <= to);
}

function calloutFoldAtLine(
  index: CalloutSourceIndex,
  headerLineFrom: number,
): CalloutRange | null {
  const callout = index.callouts.find(
    ({ header, headerLine }) =>
      header?.fold && headerLine.from === headerLineFrom,
  );
  return callout ? calloutFoldRange(callout) : null;
}

function isFolded(state: EditorState, { from, to }: CalloutRange): boolean {
  let folded = false;
  foldedRanges(state).between(from, from, (start, end) => {
    if (start === from && end === to) folded = true;
  });
  return folded;
}

function toggle(view: EditorView, headerLineFrom: number): void {
  const { state } = view;
  const index = calloutContext(state);
  const body = index && calloutFoldAtLine(index, headerLineFrom);
  if (!body) return;
  const folded = isFolded(state, body);
  const { selection } = state;
  const nextSelection = folded
    ? selection
    : EditorSelection.create(
        selection.ranges.map((range) =>
          hidesSelectionEndpoint(body, range)
            ? EditorSelection.cursor(body.from)
            : range,
        ),
        selection.mainIndex,
      );
  view.dispatch({
    ...(nextSelection.eq(selection, true) ? {} : { selection: nextSelection }),
    effects: (folded ? unfoldEffect : foldEffect).of(body),
    annotations: Transaction.addToHistory.of(false),
  });
  view.focus();
}

class SourceCalloutFoldMarker extends GutterMarker {
  constructor(
    readonly headerLineFrom: number,
    readonly folded: boolean,
  ) {
    super();
  }

  eq(other: SourceCalloutFoldMarker): boolean {
    return (
      this.headerLineFrom === other.headerLineFrom &&
      this.folded === other.folded
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const button = view.dom.ownerDocument!.createElement("button");
    button.type = "button";
    button.setAttribute(
      "aria-label",
      this.folded ? "Expand Callout" : "Collapse Callout",
    );
    button.setAttribute("aria-expanded", String(!this.folded));
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => toggle(view, this.headerLineFrom));
    return button;
  }
}

const sourceCalloutFoldGutter = gutter({
  class: "paraflow-source-callout-fold",
  lineMarker({ state }, line) {
    const index = calloutSourceIndex(state.doc, syntaxTree(state));
    const body = calloutFoldAtLine(index, line.from);
    return body
      ? new SourceCalloutFoldMarker(line.from, isFolded(state, body))
      : null;
  },
  lineMarkerChange(update) {
    return (
      foldedRanges(update.startState) !== foldedRanges(update.state) ||
      syntaxTree(update.startState) !== syntaxTree(update.state)
    );
  },
});

export const sourceCalloutFolding = [
  codeFolding({
    placeholderDOM(view, unfold) {
      const placeholder = view.dom.ownerDocument!.createElement("span");
      placeholder.className = "cm-foldPlaceholder";
      placeholder.textContent = "…";
      placeholder.setAttribute("aria-label", "Expand Callout");
      placeholder.title = "Expand Callout";
      placeholder.addEventListener("click", unfold);
      return placeholder;
    },
  }),
  Prec.low(sourceCalloutFoldGutter),
  EditorState.transactionExtender.of((transaction) => {
    if (!transaction.docChanged && !transaction.selection) return null;
    const { startState, changes } = transaction;
    const effects: StateEffect<CalloutRange>[] = [];
    foldedRanges(startState).between(0, startState.doc.length, (from, to) => {
      const mapped = unfoldEffect.of({ from, to }).map(changes);
      if (
        mapped &&
        (changes.touchesRange(startState.doc.lineAt(from).from, to) ||
          transaction.newSelection.ranges.some((range) =>
            hidesSelectionEndpoint(mapped.value, range),
          ))
      )
        effects.push(mapped);
    });
    return effects.length ? { effects } : null;
  }),
  EditorView.baseTheme({
    ".paraflow-source-callout-fold": {
      minWidth: ".9em",
    },
    ".paraflow-source-callout-fold button": {
      border: "0",
      background: "transparent",
      color: "var(--paraflow-muted, GrayText)",
      cursor: "pointer",
      width: ".9em",
      height: "1.25em",
      padding: "0",
      fontSize: "inherit",
      display: "grid",
      placeItems: "center",
    },
    ".paraflow-source-callout-fold button::before": {
      content: '""',
      width: ".32em",
      height: ".32em",
      borderInlineEnd: "1px solid",
      borderBlockEnd: "1px solid",
      transform: "rotate(-45deg)",
    },
    '.paraflow-source-callout-fold button[aria-expanded="true"]::before': {
      transform: "rotate(45deg)",
    },
    ".paraflow-source-callout-fold button:hover": {
      color: "var(--paraflow-link, AccentColor)",
    },
    '.cm-content[data-paraflow-editor-mode="source"] .cm-foldPlaceholder': {
      border: "0",
      background: "transparent",
      color: "var(--paraflow-muted, GrayText)",
    },
  }),
];
