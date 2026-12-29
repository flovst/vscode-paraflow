import { searchableDecorations } from "../../searchReveal";
import { syntaxTree } from "@codemirror/language";
import {
  StateField,
  type EditorState,
  type Extension,
  type Transaction,
} from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { listBodyRowAt, listContext, listContextState } from "./context";
import { nonBodyText } from "../../blockDisplay";
import { plainBlockChange } from "../../plainBlockChange";
import {
  containerPresentation,
  listBodySlot,
} from "../../containerPresentation";
import { createStructuredListStateExtension } from "./state";
import { listExits } from "./exitSpacing";
import { listFoldAnchors } from "./folding";
import { listMarkerFor, type CheckboxHandler } from "./marker";
import { tablePresentationOwnsLine } from "../table/presentationState";
import {
  mathPresentation,
  mathPresentationHidesRange,
  mathPresentationOwnsLine,
} from "../math/presentation";
import { codePresentationOwnsLine } from "../codeBlock/presentation";
import { codeDraftAt } from "../codeBlock/draft";
import { quoteDraftAt } from "../quote/draft";
import { createListSelectionViewExtension } from "./selectionView";
import { EDITOR_TYPOGRAPHY, TASK_MARKER_COLORS } from "../../themes/appearance";
import { calloutSourceIndex } from "../callout/sourceModel";

function decorations(
  state: EditorState,
  onCheckbox?: CheckboxHandler,
): DecorationSet {
  const context = listContext(state);
  if (!context) return Decoration.none;
  const { model } = context;
  const callouts = calloutSourceIndex(state.doc, syntaxTree(state));
  const ranges = [];
  const markerExits = new Set<number>();
  const separators = new Set<number>();
  for (const exit of state.field(listExits)) {
    if (listBodyRowAt(context, exit.lineFrom)?.kind !== "additional") continue;
    markerExits.add(exit.lineFrom);
    if (exit.before !== undefined) separators.add(exit.before);
    if (exit.after !== undefined) separators.add(exit.after);
  }
  for (const run of context.blankRuns) {
    const singleGap = run.rows.length === 1 && !run.opaqueBoundary;
    for (const row of run.rows) {
      if (row.kind !== "editable") {
        const { to } = state.doc.lineAt(row.from);
        if (to > row.from) ranges.push(nonBodyText.range(row.from, to));
      }
      if (separators.has(row.from) && row.kind !== "editable") {
        ranges.push(Decoration.line({
          class: "paraflow-list-marker-exit-gap paraflow-paragraph-folded",
        }).range(row.from));
        continue;
      }
      ranges.push(
        Decoration.line({
          attributes: {
            class: `paraflow-list-blank-${row.kind} paraflow-paragraph-${row.kind}${singleGap ? " paraflow-list-single-gap" : ""}`,
          },
        }).range(row.from),
      );
    }
  }
  model.items.forEach((item, index) => {
    if (
      tablePresentationOwnsLine(
        state,
        state.doc.lineAt(item.prefix.full.from).from,
      )
    )
      return;
    ranges.push(
      Decoration.replace({
        widget: listMarkerFor(state, index, onCheckbox),
      }).range(item.prefix.full.from, item.prefix.full.to),
    );
  });
  for (const row of context.rows) {
    if (
      tablePresentationOwnsLine(state, row.line.from) ||
      codePresentationOwnsLine(state, row.line.from) ||
      mathPresentationOwnsLine(state, row.line.from)
    )
      continue;
    const item = model.items[row.item];
    const path = model.containerLine(row.item, row.lineNumber);
    ranges.push(
      Decoration.line({
        attributes: {
          class: `paraflow-list-row paraflow-list-row-${row.kind}${markerExits.has(row.line.from) ? " paraflow-list-marker-exit" : ""}`,
          "data-list-depth": String(item.depth),
          style: `--paraflow-list-depth:${item.depth};--paraflow-list-body-slot:${listBodySlot(model, item)};${containerPresentation(model, [...path.ancestors, { kind: "list", syntax: item.syntax, prefix: null }], callouts).style}`,
        },
      }).range(row.line.from),
    );
    if (
      row.kind !== "marker" &&
      row.body.from > path.origin &&
      !mathPresentationHidesRange(state, path.origin, row.body.from)
    ) {
      ranges.push(Decoration.replace({}).range(path.origin, row.body.from));
    }
    for (const part of path.ancestors) {
      const prefix = part.prefix;
      if (
        part.kind === "list" &&
        prefix &&
        prefix.to <= path.origin &&
        /^[ \t]*$/.test(state.sliceDoc(prefix.from, prefix.to)) &&
        !mathPresentationHidesRange(state, prefix.from, prefix.to)
      )
        ranges.push(Decoration.replace({}).range(prefix.from, prefix.to));
    }
  }
  return Decoration.set(ranges, true);
}

// Quotes share list prefixes, folds and hidden lines. A draft or an
// explicit exit can change that presentation even outside the edited word.
export function canMapListDecorations({ startState, state }: Transaction) {
  return [startState, state].every(s => {
    const context = listContext(s);
    return context && !context.createdBodies.length && !listFoldAnchors(s).length &&
      !s.field(listExits).length && !quoteDraftAt(s) && !codeDraftAt(s) &&
      !s.field(mathPresentation, false)?.active.length;
  });
}

export function createStructuredListPresentationExtension(
  onCheckbox?: CheckboxHandler,
): Extension {
  const presentation = StateField.define<DecorationSet>({
    create: (state) => decorations(state, onCheckbox),
    update(value, transaction) {
      if (plainBlockChange(transaction) && canMapListDecorations(transaction))
        return value.map(transaction.changes);
      return listContext(transaction.startState) !== listContext(transaction.state) ||
      listFoldAnchors(transaction.startState) !==
        listFoldAnchors(transaction.state) ||
      codeDraftAt(transaction.startState) !== codeDraftAt(transaction.state) ||
      transaction.startState.field(mathPresentation, false) !==
        transaction.state.field(mathPresentation, false)
        ? decorations(transaction.state, onCheckbox)
        : value;
    },
    provide: (field) => searchableDecorations(field, (value) => value),
  });
  return [
    createListSelectionViewExtension(),
    createStructuredListStateExtension(),
    listContextState,
    presentation,
    EditorView.updateListener.of((update) => {
      const { state, view } = update;
      const { head, empty } = state.selection.main;
      if (
        !update.docChanged ||
        !update.selectionSet ||
        !empty ||
        !view.hasFocus ||
        !update.transactions.some(
          (transaction) =>
            transaction.isUserEvent("input") || transaction.isUserEvent("redo"),
        )
      )
        return;
      const context = listContext(state);
      if (!context) return;
      const body = listBodyRowAt(context, head);
      const lineNumber = state.doc.lineAt(head).number;
      if (lineNumber === 1) return;
      const previous = listBodyRowAt(
        context,
        state.doc.line(lineNumber - 1).from,
      );
      if (
        body?.kind !== "additional" ||
        head !== body.body.from ||
        previous?.kind !== "marker" ||
        previous.item !== body.item ||
        previous.body.from !== previous.body.to
      )
        return;
      const selection = view.contentDOM.ownerDocument!.getSelection();
      const anchor = selection?.anchorNode;
      if (
        !anchor ||
        !view.contentDOM.contains(anchor) ||
        view.posAtDOM(anchor, selection.anchorOffset) !== previous.body.to
      )
        return;
      // Gecko can retain its DOM caret on the empty marker above the split.
      const { node, offset } = view.domAtPos(head);
      selection.collapse(node, offset);
    }),
    EditorView.baseTheme({
      ".cm-line.paraflow-list-row": {
        position: "relative",
        paddingLeft: "var(--paraflow-container-padding)",
      },
      ".cm-line.paraflow-list-row-marker":
        {
          paddingBlock: "var(--paraflow-list-row-padding, 0px)",
        },
      ".paraflow-list-marker-exit-gap + .cm-line.paraflow-list-marker-exit": {
        paddingBlockStart: "var(--paraflow-list-row-padding, 0px)",
      },
      ".cm-line.paraflow-list-marker-exit:has(+ .paraflow-list-marker-exit-gap)": {
        paddingBlockEnd: "var(--paraflow-list-row-padding, 0px)",
      },
      // At an explicit paragraph break the gap owns the spacing. Converting
      // "+text" to "+ text" must not add padding or shrink that gap.
      ".cm-line.paraflow-list-row-marker:has(+ .paraflow-paragraph-gap-head)":
        {
          paddingBlockEnd: "0",
        },
      ".paraflow-paragraph-gap-head + .cm-line.paraflow-list-row-marker":
        {
          paddingBlockStart: "0",
          "--paraflow-list-marker-top": "0px",
        },
      ':root[data-paraflow-theme="github"] & .paraflow-list-row-marker + .cm-line.paraflow-list-single-gap.paraflow-list-blank-gap-head:has(+ .paraflow-list-row-marker)':
        {
          height: "var(--paraflow-body-paragraph-gap)",
        },
      ".paraflow-list-marker": {
        position: "relative",
        display: "inline-flex",
        boxSizing: "border-box",
        width: "var(--paraflow-list-body-slot)",
        marginLeft: `calc(var(--paraflow-list-depth) * ${EDITOR_TYPOGRAPHY.listIndent})`,
        paddingRight: ".5em",
        justifyContent: "flex-end",
        alignItems: "center",
        gap: ".25em",
      },
      ".paraflow-list-row .paraflow-list-marker, .paraflow-callout-header-projected .paraflow-list-marker":
        {
          position: "absolute",
          left: "var(--paraflow-list-marker-offset)",
          marginLeft: "0",
          top: "var(--paraflow-list-marker-top, var(--paraflow-list-row-padding, 0px))",
          height: "1lh",
        },
      ".paraflow-list-marker > span": {
        whiteSpace: "nowrap",
      },
      ".paraflow-list-marker .paraflow-list-bullet": {
        display: "inline-block",
        boxSizing: "border-box",
        flex: "none",
        inlineSize: EDITOR_TYPOGRAPHY.bulletSize,
        blockSize: EDITOR_TYPOGRAPHY.bulletSize,
        aspectRatio: "1",
        borderRadius: "var(--paraflow-list-bullet-radius, 50%)",
        backgroundColor: "var(--paraflow-list-bullet-fill, currentColor)",
        border: "var(--paraflow-list-bullet-border, 0)",
        marginInlineEnd: ".18em",
        overflow: "hidden",
        textIndent: "1em",
      },
      '.paraflow-list-bullet[data-list-depth="1"]': {
        border: "var(--paraflow-list-bullet-border, 1px solid currentColor)",
        backgroundColor: "var(--paraflow-list-bullet-fill, transparent)",
      },
      '.paraflow-list-bullet:not([data-list-depth="0"], [data-list-depth="1"])':
        {
          borderRadius: "var(--paraflow-list-bullet-radius, 0)",
        },
      ".paraflow-list-marker input": {
        appearance: "none",
        display: "inline-grid",
        placeItems: "center",
        margin: "0",
        boxSizing: "border-box",
        flex: "none",
        font: "inherit",
        inlineSize: "1em",
        blockSize: "1em",
        aspectRatio: "1",
        alignSelf: "center",
        backgroundColor: "transparent",
        border: `1px solid ${TASK_MARKER_COLORS.border}`,
        borderRadius: ".22em",
        cursor: "pointer",
      },
      ".paraflow-list-marker input:checked": {
        backgroundColor: TASK_MARKER_COLORS.accent,
        borderColor: TASK_MARKER_COLORS.accent,
      },
      ".paraflow-list-marker input:checked::before": {
        content: '""',
        boxSizing: "border-box",
        width: ".55em",
        height: ".32em",
        borderInlineStart: `.12em solid ${TASK_MARKER_COLORS.check}`,
        borderBlockEnd: `.12em solid ${TASK_MARKER_COLORS.check}`,
        transform: "translateY(-.06em) rotate(-45deg)",
      },
      ".paraflow-list-caret-metric": {
        position: "absolute",
        left: "100%",
        top: "0",
        pointerEvents: "none",
        userSelect: "none",
      },
      ".paraflow-list-fold": {
        position: "absolute",
        right: "100%",
        top: "50%",
        transform: "translateY(-50%)",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: "12px",
        height: "16px",
        padding: "0",
        margin: "0",
        border: "0",
        background: "none",
        color: "inherit",
        opacity: "0",
        pointerEvents: "none",
        cursor: "pointer",
      },
      ".cm-line:hover .paraflow-list-fold, .paraflow-table-block:hover > .paraflow-list-marker .paraflow-list-fold, .paraflow-list-fold:focus-visible":
        {
          opacity: ".7",
          pointerEvents: "auto",
        },
      ".paraflow-list-fold::before": {
        content: '""',
        width: ".35em",
        height: ".35em",
        borderRight: "1px solid currentColor",
        borderBottom: "1px solid currentColor",
        transform: "rotate(45deg)",
      },
      '.paraflow-list-fold[aria-expanded="false"]::before': {
        transform: "rotate(-45deg)",
      },
    }),
  ];
}
