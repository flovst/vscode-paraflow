import {
  EditorSelection,
  EditorState,
  Facet,
  Prec,
  StateField,
  StateEffect,
  type Extension,
  type Transaction,
  type TransactionSpec,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  WidgetType,
  keymap,
  type DecorationSet,
} from "@codemirror/view";

import {
  bodyParagraphs,
  paragraphMapping,
  firstEndingAtOrAfter,
  paragraphRuns,
  paragraphRunState,
  structuralBoundaryGaps,
} from ".";
import { calloutContext } from "../callout/context";
import { documentTailSelection } from "./virtualTail";
import { adjacentHtmlPosition } from "../htmlBlockPresentation";
import { EDITOR_TYPOGRAPHY } from "../../themes/appearance";
import { deferCodeCompositionEnd } from "../codeBlock/composition";
import {
  hidesWholeFrontmatter,
  normalizeMetadataCaret,
} from "../metadataPresentation";
import {
  compositionProjectionEnd,
  deferCompositionProjectionEnd,
} from "../../interaction/compositionProjectionEnd";
import {
  paragraphGapBoundary,
  runParagraphDelete,
  runParagraphNavigation,
  type ParagraphNavigation,
} from "./navigation";

const presentation = StateField.define<DecorationSet>({
  create: (state) => decorations(state),
  update(value, transaction) {
    if (hidesWholeFrontmatter(transaction.startState) !== hidesWholeFrontmatter(transaction.state))
      return decorations(transaction.state);
    if (transaction.docChanged && paragraphMapping(transaction))
      return value.map(transaction.changes);
    return transaction.startState.field(paragraphRunState, false) ===
      transaction.state.field(paragraphRunState) ? value : decorations(transaction.state);
  },
  provide: (field) => EditorView.decorations.from(field),
});

export const paragraphPresentationEnabled = Facet.define<boolean, boolean>({
  combine: (values) => values.some(Boolean),
});

const setComposing = StateEffect.define<boolean>();
const composing = StateField.define<boolean>({
  create: () => false,
  update(value, transaction) {
    if (transaction.reconfigured) return false;
    return transaction.effects.reduce(
      (current, effect) => (effect.is(setComposing) ? effect.value : current),
      value,
    );
  },
});

export function paragraphSelectionFilter(
  transaction: Transaction,
): Transaction | readonly TransactionSpec[] {
  if (
    !transaction.state.facet(paragraphPresentationEnabled) ||
    transaction.state.field(composing) ||
    (!transaction.selection &&
      !transaction.reconfigured &&
      transaction.startState.field(composing, false) ===
        transaction.state.field(composing) &&
      transaction.startState.field(paragraphRunState, false) ===
        transaction.state.field(paragraphRunState, false)) ||
    transaction.docChanged ||
    transaction.isUserEvent("undo") ||
    transaction.isUserEvent("redo") ||
    // A zero-length source search (for example ^$) must retain its exact offset.
    // Normal pointer/keyboard navigation still skips structural separators.
    transaction.isUserEvent("select.search") ||
    transaction.newSelection.ranges.length !== 1
  )
    return transaction;
  const range = transaction.newSelection.main;
  const previousHead = transaction.startState.selection.main.head;
  const direction = transaction.isUserEvent("select.fromTail") ? -1 : range.head - previousHead;
  let head = normalizedParagraphCaret(
    transaction.state,
    range.head,
    direction,
    Boolean(transaction.selection),
  );
  // A block-sized caret at a replacement edge obscures the whole preview.
  // Step past the block and its layout separator, retaining authored rows.
  if (transaction.isUserEvent("select") && !transaction.isUserEvent("select.pointer") &&
      !transaction.isUserEvent("select.tail")) {
    const state = transaction.state;
    for (;;) {
      const next = adjacentHtmlPosition(state, head, direction);
      if (next === head) break;
      if (range.empty && direction > 0 && (next === null || next === state.doc.length)) {
        const tail = documentTailSelection(state);
        if (tail) return [transaction, { ...tail, sequential: true }];
      }
      if (next === null) {
        if (range.empty) head = previousHead;
        break;
      }
      const target = normalizedParagraphCaret(state, next, direction, true);
      if (direction > 0 ? target <= head : target >= head) break;
      const header = direction > 0 && calloutContext(state)?.callouts.find(c => c.headerLine.from === target)?.header;
      head = header ? header.title.from : target;
    }
  }
  return head === range.head
    ? transaction
    : [
        transaction,
        {
          selection: EditorSelection.create([
            range.empty ? EditorSelection.cursor(
              head,
              head > range.head ? 1 : -1,
              range.bidiLevel ?? undefined,
              range.goalColumn,
            ) : EditorSelection.range(range.anchor, head, range.goalColumn, range.bidiLevel ?? undefined),
          ]),
          sequential: true,
        },
      ];
}

function normalizedParagraphCaret(
  state: EditorState,
  head: number,
  direction: number,
  explicitSelection: boolean,
): number {
  // Switching modes retains the source selection until Live Preview receives input.
  if (explicitSelection) head = normalizeMetadataCaret(state, head, direction);
  const runs = paragraphRuns(state);
  const run = runs[firstEndingAtOrAfter(runs, head)];
  if (run && run.from <= head) {
    if (
      run.kind === "leading" &&
      run.to - run.from === 1 &&
      head === run.from &&
      !run.editableAnchors.includes(head)
    )
      return paragraphGapBoundary(state, run.to, 1);
    const gap = run.gaps.find((item) => item.from < head && head < item.to);
    if (!gap) return head;
    const forward = direction
      ? direction > 0
      : head - gap.from >= gap.to - head;
    return paragraphGapBoundary(
      state,
      forward ? gap.to : gap.from,
      forward ? 1 : -1,
    );
  }
  return head;
}

class StructuralGap extends WidgetType {
  toDOM(view: EditorView): HTMLElement {
    const element = view.dom.ownerDocument!.createElement("div");
    element.className = "paraflow-structural-gap";
    element.contentEditable = "false";
    element.setAttribute("aria-hidden", "true");
    return element;
  }
}

const structuralGap = Decoration.widget({
  widget: new StructuralGap(),
  side: -1,
  block: true,
});

const paragraphStart = Decoration.line({
  class: "paraflow-body-paragraph-start",
});
const paragraphGap = Decoration.line({
  class: "paraflow-paragraph-gap-head paraflow-body-paragraph-gap",
});

function decorations(
  state: Parameters<typeof paragraphRuns>[0],
): DecorationSet {
  const paragraphs = bodyParagraphs(state);
  const starts = new Set(paragraphs.map(({ from }) => from));
  const ends = new Set(paragraphs.map(({ to }) => to));
  return Decoration.set(
    [
      ...paragraphs.map(({ from }) =>
        paragraphStart.range(state.doc.lineAt(from).from),
      ),
      ...paragraphRuns(state).flatMap((run) => {
        const betweenParagraphs = ends.has(run.from) && starts.has(run.to);
        return run.rows.map((row) =>
          (betweenParagraphs && row.kind === "gap-head"
            ? paragraphGap
            : Decoration.line({ class: `paraflow-paragraph-${row.kind}` })
          ).range(row.position),
        );
      }),
      ...structuralBoundaryGaps(state).map((position) =>
        structuralGap.range(position),
      ),
    ],
    true,
  );
}

export function createParagraphPresentationExtension(): Extension {
  return [
    composing,
    compositionProjectionEnd,
    EditorView.domEventHandlers({
      compositionstart(_event, view) {
        view.dispatch({ effects: setComposing.of(true) });
        return false;
      },
      compositionend(_event, view) {
        const effect = setComposing.of(false);
        if (!deferCodeCompositionEnd(view, effect))
          deferCompositionProjectionEnd(view, effect);
        return false;
      },
      blur(_event, view) {
        if (view.state.field(composing))
          view.dispatch({ effects: setComposing.of(false) });
        return false;
      },
    }),
    paragraphRunState,
    presentation,
    paragraphPresentationEnabled.of(true),
    Prec.highest(
      keymap.of([
        ...(
          [
            "left",
            "right",
            "up",
            "down",
            "home",
            "end",
          ] as ParagraphNavigation[]
        ).map((operation) => ({
          key:
            operation === "home"
              ? "Home"
              : operation === "end"
                ? "End"
                : `Arrow${operation[0].toUpperCase()}${operation.slice(1)}`,
          run: (view: EditorView) => runParagraphNavigation(view, operation),
          shift: (view: EditorView) => runParagraphNavigation(view, operation, true),
        })),
        {
          key: "Backspace",
          run: (view) => runParagraphDelete(view, "backspace"),
        },
        { key: "Delete", run: (view) => runParagraphDelete(view, "delete") },
      ]),
    ),
    EditorView.baseTheme({
      '.cm-content[data-paraflow-editor-mode="live"]': {
        "--paraflow-paragraph-gap": `var(--paraflow-block-gap, ${EDITOR_TYPOGRAPHY.paragraphGap})`,
        "--paraflow-body-line-height": `var(--paraflow-document-line-height, ${EDITOR_TYPOGRAPHY.bodyLineHeight})`,
        lineHeight: "var(--paraflow-body-line-height)",
      },
      ".cm-line.paraflow-paragraph-gap-head": {
        height:
          "var(--paraflow-body-gap-override, var(--paraflow-paragraph-gap))",
        minHeight: "0",
        lineHeight: "0",
        paddingTop: "0",
        paddingBottom: "0",
        overflow: "hidden",
      },
      ":root[data-paraflow-paragraph-indent] & .cm-line.paraflow-body-paragraph-start":
        {
          textIndent: "2em",
        },
      ":root[data-paraflow-paragraph-spacing] & .cm-line.paraflow-body-paragraph-gap":
        {
          "--paraflow-body-gap-override":
            "var(--paraflow-paragraph-spacing-override)",
        },
      ".paraflow-structural-gap": {
        height: "var(--paraflow-paragraph-gap)",
        pointerEvents: "none",
      },
      ':root[data-paraflow-theme="github"] & .cm-line.paraflow-paragraph-gap-head:not(.paraflow-list-blank-gap-head, .paraflow-quote-row, .paraflow-callout-row, :has(+ :is(.paraflow-table-block, .paraflow-html-table)))':
        {
          height:
            "var(--paraflow-body-gap-override, var(--paraflow-body-paragraph-gap))",
        },
      ':root[data-paraflow-theme="github"] & :is(.paraflow-paragraph-gap-head, .paraflow-structural-gap):is(.paraflow-code-last + *, :has(+ .paraflow-code-first)):not(:has(+ :is(.paraflow-table-block, .paraflow-html-table)))':
        {
          height: "var(--paraflow-code-block-gap)",
        },
      ':root[data-paraflow-theme="github"] & :is(.paraflow-paragraph-gap-head, .paraflow-structural-gap):is([class*="paraflow-heading-"] + *, :has(+ [class*="paraflow-heading-"]), :has(+ .paraflow-paragraph-folded + [class*="paraflow-heading-"])):not(:has(+ :is(.paraflow-table-block, .paraflow-html-table)))':
        {
          height: "var(--paraflow-heading-gap)",
        },
      ':root[data-paraflow-theme="github"] & :is(.paraflow-table-block, .paraflow-html-table) + :is(.paraflow-paragraph-gap-head, .paraflow-structural-gap):not(:has(+ :is(.paraflow-table-block, .paraflow-html-table)))':
        {
          height: "var(--paraflow-table-after-gap)",
        },
      "& :is(.paraflow-paragraph-gap-head, .paraflow-structural-gap):has(+ :is(.paraflow-table-block, .paraflow-html-table))":
        {
          height: "0",
        },
      ".cm-line.paraflow-paragraph-folded": {
        height: "0",
        minHeight: "0",
        lineHeight: "0",
        paddingTop: "0",
        paddingBottom: "0",
        overflow: "hidden",
      },
      ".cm-line.paraflow-paragraph-editable": {
        lineHeight: "var(--paraflow-body-line-height)",
      },
    }),
  ];
}
