import { searchableDecorations } from "../../searchReveal";
import { EDITOR_TYPOGRAPHY } from "../../themes/appearance";
import { invertedEffects, isolateHistory } from "@codemirror/commands";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import {
  EditorSelection,
  EditorState,
  Facet,
  Prec,
  StateEffect,
  StateField,
  Transaction,
  type ChangeDesc,
  type Extension,
  type TransactionSpec,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  keymap,
  ViewPlugin,
  type DecorationSet,
} from "@codemirror/view";

import { externalSyntaxRanges } from "../../markdownContext";
import { createContainerSource } from "../../containerSource";
import { plainBlockChange } from "../../plainBlockChange";
import { calloutForQuote, calloutSourceIndex } from "../callout/sourceModel";
import {
  firstEndingAtOrAfter,
  ordinaryInlineBodyAllowsCaret,
  rawHtmlOwnedPositions,
  rawHtmlOwnsCaret,
} from "../paragraph";
import { bodyTabInsertion, removeLastLeadingBodyTab } from "../paragraph/tab";
import { deferCodeCompositionEnd } from "../codeBlock/composition";
import {
  compositionProjectionEnd,
  deferCompositionProjectionEnd,
} from "../../interaction/compositionProjectionEnd";

export const headingProjectionEnabled = Facet.define<boolean, boolean>({
  combine: (values) => values.some(Boolean),
});

interface Heading {
  kind: "atx" | "setext";
  from: number;
  to: number;
  level: number;
  contentFrom: number;
  contentTo: number;
  prefixTo: number;
  quoted?: boolean;
  lines: Array<{ from: number; contentFrom: number; to: number }>;
}

interface HeadingDraft {
  from: number;
  to: number;
  prefixTo: number;
  level: number;
  phase: "prefix-only" | "empty-body" | "active-body";
}

const restoreDraft = StateEffect.define<HeadingDraft | null>({
  map: (draft, changes) =>
    draft && {
      ...draft,
      from: changes.mapPos(draft.from, -1),
      to: changes.mapPos(draft.to, 1),
      prefixTo: changes.mapPos(draft.prefixTo, 1),
    },
});
function mapHeading(heading: Heading, changes: ChangeDesc): Heading {
  return {
    ...heading,
    from: changes.mapPos(heading.from, -1),
    to: changes.mapPos(heading.to, 1),
    contentFrom: changes.mapPos(heading.contentFrom, -1),
    contentTo: changes.mapPos(heading.contentTo, 1),
    prefixTo: changes.mapPos(heading.prefixTo, -1),
    lines: heading.lines.map((line) => ({
      from: changes.mapPos(line.from, -1),
      contentFrom: changes.mapPos(line.contentFrom, -1),
      to: changes.mapPos(line.to, 1),
    })),
  };
}
const restoreEmptySetext = StateEffect.define<readonly Heading[]>({
  map: (headings, changes) => headings.map(heading => mapHeading(heading, changes)),
});
const setComposition = StateEffect.define<boolean>();
const headingComposing = StateField.define<boolean>({
  create: () => false,
  update(value, transaction) {
    if (transaction.reconfigured) return false;
    for (const effect of transaction.effects)
      if (effect.is(setComposition)) value = effect.value;
    return value;
  },
});

function headingsIn(state: EditorState): Heading[] {
  const tree =
    ensureSyntaxTree(state, state.doc.length, 50) ?? syntaxTree(state);
  const excluded = externalSyntaxRanges(state, tree);
  const candidates: Array<typeof tree.topNode> = [];
  tree.iterate({
    enter({ name, node }) {
      if (
        (node.parent?.name === "Document" || node.parent?.name === "Blockquote") &&
        /^(ATX|Setext)Heading[1-6]$/.test(name)
      )
        candidates.push(node);
      return /^(Document|Blockquote|BulletList|OrderedList|ListItem)$/.test(
        name,
      );
    },
  });
  const htmlOwned = rawHtmlOwnedPositions(
    state,
    tree,
    candidates.map((node) => node.from),
    excluded,
  );
  const headings: Heading[] = [];
  let excludedAt = 0;
  for (const node of candidates) {
    const match = /^(ATX|Setext)Heading([1-6])$/.exec(node.name)!;
    if (htmlOwned.has(node.from)) continue;
    while (excludedAt < excluded.length && excluded[excludedAt].to < node.from)
      excludedAt++;
    if (excludedAt < excluded.length && excluded[excludedAt].from <= node.to)
      continue;
    const quote = node.parent?.name === "Blockquote" ? node.parent : null;
    const callout =
      quote && calloutForQuote(calloutSourceIndex(state.doc, tree), quote.from);
    if (quote && !callout?.header) continue;
    let first = state.doc.lineAt(node.from);
    if (callout?.headerLine.from === first.from)
      first = state.doc.line(first.number + 1);
    if (match[1] === "ATX") {
      // The quote prefix belongs to the Callout, even when Backspace removes the heading.
      const from = quote ? node.from : first.from;
      const prefix = /^ {0,3}#{1,6}(?:[ \t]+|$)/.exec(first.text.slice(from - first.from));
      if (!prefix) continue;
      const closing = /[ \t]+#+[ \t]*$/.exec(first.text);
      const contentFrom = from + prefix[0].length;
      const contentTo = closing
        ? Math.max(contentFrom, first.from + closing.index)
        : first.to;
      headings.push({
        kind: "atx",
        from,
        quoted: Boolean(quote),
        to: first.to,
        level: Number(match[2]),
        contentFrom,
        contentTo,
        prefixTo: contentFrom,
        lines: [{ from: first.from, contentFrom, to: contentTo }],
      });
    } else {
      const underline = state.doc.lineAt(node.to);
      const contentTo = state.doc.line(underline.number - 1).to;
      if (first.number >= underline.number) continue;
      const lines = [];
      for (let number = first.number; number < underline.number; number++) {
        const line = state.doc.line(number);
        const contentFrom = quote
          ? createContainerSource(state.doc, tree)
              .ancestors(node, line)
              .reduce(
                (from, { prefix }) => Math.max(from, prefix?.to ?? from),
                line.from,
              )
          : number === first.number
            ? node.from
            : line.from;
        lines.push({
          from: line.from,
          contentFrom,
          to: line.to,
        });
      }
      headings.push({
        kind: "setext",
        from: first.from,
        to: node.to,
        level: Number(match[2]),
        contentFrom: lines[0].contentFrom,
        contentTo,
        prefixTo: lines[0].contentFrom,
        quoted: Boolean(quote),
        lines,
      });
    }
  }
  return headings;
}

function draftAtSelection(state: EditorState): HeadingDraft | null {
  if (state.selection.ranges.length !== 1) return null;
  const { anchor, head } = state.selection.main;
  const line = state.doc.lineAt(head);
  if (state.doc.lineAt(anchor).from !== line.from) return null;
  const match = /^ {0,3}(#{1,6})(?:([ \t]+)(.*))?$/.exec(line.text);
  if (!match) return null;
  const tree = ensureSyntaxTree(state, line.to, 50) ?? syntaxTree(state);
  let node = tree.resolveInner(head, head === line.from ? 1 : -1);
  while (node.parent && node.parent.name !== "Document") node = node.parent;
  if (
    node.parent?.name !== "Document" ||
    rawHtmlOwnsCaret(state, tree, line.from) ||
    (node.name !== "Paragraph" && !/^ATXHeading[1-6]$/.test(node.name)) ||
    externalSyntaxRanges(state, tree, line.to).some(
      (range) => range.from <= line.to && line.from <= range.to,
    )
  )
    return null;
  const prefixTo = line.from + line.text.length - (match[3]?.length ?? 0);
  return {
    from: line.from,
    to: line.to,
    prefixTo,
    level: match[1].length,
    phase:
      match[2] === undefined
        ? "prefix-only"
        : match[3]?.length
          ? "active-body"
          : "empty-body",
  };
}

function updateDraft(
  draft: HeadingDraft | null,
  transaction: Transaction,
): HeadingDraft | null {
  const restored = transaction.effects
    .filter((effect) => effect.is(restoreDraft))
    .at(-1);
  if (restored) return restored.value;
  if (
    transaction.docChanged &&
    !transaction.isUserEvent("input") &&
    !transaction.isUserEvent("delete")
  )
    return null;
  const candidate = draftAtSelection(transaction.state);
  if (!candidate) return null;
  if (draft) {
    let removed = false;
    transaction.changes.iterChangedRanges((from, to) => {
      if (from <= draft.from && to > draft.to) removed = true;
    });
    return !removed &&
      transaction.changes.mapPos(draft.from, -1) === candidate.from
      ? candidate
      : null;
  }
  if (
    !transaction.docChanged ||
    !transaction.isUserEvent("input") ||
    !transaction.state.facet(headingProjectionEnabled) ||
    !transaction.state.selection.main.empty ||
    transaction.startState.readOnly
  )
    return null;
  const previous = transaction.startState.doc.lineAt(
    transaction.changes.invertedDesc.mapPos(candidate.from, -1),
  );
  return previous.text.trim() === "" ? candidate : null;
}

function projection(
  state: EditorState,
  headings: readonly Heading[],
  draft: HeadingDraft | null,
): DecorationSet {
  const ranges = [];
  for (const heading of headings) {
    if (heading.from === draft?.from) continue;
    for (const line of heading.lines)
      ranges.push(
        Decoration.line({
          class: `paraflow-heading paraflow-heading-${heading.level}${heading.quoted ? " paraflow-quoted-heading" : ""}`,
        }).range(line.from),
      );
    if (heading.kind === "atx")
      ranges.push(Decoration.replace({}).range(heading.lines[0].from, heading.prefixTo));
    else if (heading.quoted)
      for (const row of heading.lines)
        if (row.from < row.contentFrom)
          ranges.push(Decoration.replace({}).range(row.from, row.contentFrom));
    if (heading.contentTo < heading.to)
      ranges.push(Decoration.replace({}).range(heading.contentTo, heading.to));
  }
  if (draft) {
    ranges.push(
      Decoration.line({
        attributes: {
          class: "paraflow-heading-draft",
          "data-heading-draft": draft.phase,
        },
      }).range(draft.from),
    );
    if (draft.prefixTo > draft.from)
      ranges.push(
        Decoration.mark({ class: "paraflow-heading-draft-prefix" }).range(
          draft.from,
          draft.prefixTo,
        ),
      );
  }
  return Decoration.set(ranges, true);
}

export const headingState = StateField.define<{
  headings: Heading[];
  retainedSetext: readonly Heading[];
  draft: HeadingDraft | null;
  decorations: DecorationSet;
}>({
  create(state) {
    const headings = headingsIn(state);
    return {
      headings,
      retainedSetext: [],
      draft: null,
      decorations: projection(state, headings, null),
    };
  },
  update(value, transaction) {
    if (transaction.docChanged && !value.draft && !value.retainedSetext.length &&
        !transaction.effects.some(effect => effect.is(restoreDraft) || effect.is(restoreEmptySetext))) {
      const change = plainBlockChange(transaction);
      if (change) {
        const first = firstEndingAtOrAfter(value.headings, change.from);
        if (!change.delta || first === value.headings.length) return value;
        const headings = value.headings.slice();
        for (let i = first; i < headings.length; i++)
          headings[i] = mapHeading(headings[i], transaction.changes);
        return {
          ...value, headings, decorations: value.decorations.map(transaction.changes),
        };
      }
    }
    let headings =
      transaction.docChanged ||
      transaction.reconfigured ||
      syntaxTree(transaction.startState) !== syntaxTree(transaction.state)
        ? headingsIn(transaction.state)
        : value.headings;
    const restored = transaction.effects
      .filter((effect) => effect.is(restoreEmptySetext))
      .at(-1);
    let retainedSetext: readonly Heading[] = value.retainedSetext;
    if (restored) retainedSetext = restored.value;
    else if (transaction.docChanged) {
      retainedSetext = [];
      if (
        transaction.isUserEvent("input") ||
        transaction.isUserEvent("delete")
      ) {
        retainedSetext = value.headings
          .filter((heading) => heading.kind === "setext")
          .flatMap((heading) => {
            const from = transaction.changes.mapPos(heading.from, -1);
            const contentFrom = transaction.changes.mapPos(
              heading.contentFrom,
              -1,
            );
            const contentTo = transaction.changes.mapPos(heading.contentTo, 1);
            const to = transaction.changes.mapPos(heading.to, 1);
            if (
              contentFrom !== contentTo ||
              !/^\n {0,3}(?:=+|-+)[ \t]*$/.test(
                transaction.newDoc.sliceString(contentTo, to),
              )
            )
              return [];
            return [
              {
                ...heading,
                from,
                to,
                contentFrom,
                contentTo,
                prefixTo: contentFrom,
                lines: [{ from, contentFrom, to: contentTo }],
              },
            ];
          });
      }
    }
    const draft = updateDraft(value.draft, transaction);
    if (
      headings === value.headings &&
      retainedSetext === value.retainedSetext &&
      draft?.from === value.draft?.from &&
      draft?.to === value.draft?.to &&
      draft?.prefixTo === value.draft?.prefixTo &&
      draft?.level === value.draft?.level &&
      draft?.phase === value.draft?.phase
    )
      return value;
    headings = [
      ...headings.filter(
        (heading) =>
          !retainedSetext.some((retained) => retained.from === heading.from),
      ),
      ...retainedSetext,
    ];
    return {
      headings,
      retainedSetext,
      draft,
      decorations: projection(transaction.state, headings, draft),
    };
  },
});

const sharedState: Extension = [
  headingComposing,
  headingState,
  EditorState.transactionFilter.of(filterHeadingTransaction),
  invertedEffects.of((transaction) => {
    if (!transaction.docChanged) return [];
    const before = transaction.startState.field(headingState);
    return [
      restoreDraft.of(before.draft),
      restoreEmptySetext.of(before.retainedSetext),
    ];
  }),
];

export function createHeadingStateExtension(): Extension {
  return sharedState;
}

function headingAt(state: EditorState, position: number) {
  const value = state.field(headingState);
  const { headings, draft } = value;
  // Empty Setext headings retained by history are appended out of source order.
  if (value.retainedSetext.length)
    return headings.find(item => item.from !== draft?.from && item.lines[0].from <= position && position <= item.to);
  const heading = headings[firstEndingAtOrAfter(headings, position)];
  return heading && heading.lines[0].from <= position && heading.from !== draft?.from ? heading : undefined;
}

export function normalizeHeadingCaret(
  state: EditorState,
  position: number,
  bias: number,
): number {
  if (!state.facet(headingProjectionEnabled)) return position;
  const heading = headingAt(state, position);
  if (heading) {
    if (heading.quoted) {
      const row = heading.lines.find(
        ({ from, contentFrom }) => from <= position && position < contentFrom,
      );
      if (row) return row.contentFrom;
    }
    if (
      heading.kind === "atx" &&
      heading.from <= position &&
      position < heading.prefixTo
    )
      return heading.contentFrom;
    if (heading.contentTo < position && position <= heading.to)
      return bias > 0 && heading.to < state.doc.length
        ? heading.to + 1
        : heading.contentTo;
  }
  return position;
}

function filterHeadingTransaction(
  transaction: Transaction,
): Transaction | readonly TransactionSpec[] {
  if (!transaction.state.facet(headingProjectionEnabled)) return transaction;
  if (transaction.docChanged && transaction.isUserEvent("delete")) {
    const selection = transaction.startState.selection.main;
    const heading = headingAt(transaction.startState, selection.from);
    if (heading && selection.from === heading.contentFrom && selection.to === heading.contentTo)
      return [transaction, { annotations: isolateHistory.of("full") }];
  }
  if (
    transaction.state.field(headingComposing) ||
    (!transaction.selection && !transaction.reconfigured) ||
    transaction.state.selection.ranges.length !== 1 ||
    !transaction.state.selection.main.empty ||
    transaction.docChanged ||
    transaction.isUserEvent("undo") ||
    transaction.isUserEvent("redo")
  )
    return transaction;
  const range = transaction.state.selection.main;
  const bias = range.head - transaction.startState.selection.main.head;
  const head = normalizeHeadingCaret(transaction.state, range.head, bias);
  return head === range.head
    ? transaction
    : [
        transaction,
        {
          selection: EditorSelection.cursor(head, range.assoc),
          sequential: true,
        },
      ];
}

function boundary(view: EditorView, end: boolean, extend: boolean): boolean {
  if (
    view.composing ||
    view.compositionStarted ||
    view.state.selection.ranges.length !== 1
  )
    return false;
  const range = view.state.selection.main;
  const heading = headingAt(view.state, range.head);
  if (!heading) return false;
  const row = heading.lines.find(
    (line) => line.contentFrom <= range.head && range.head <= line.to,
  );
  if (!row) return false;
  const visual = view.moveToLineBoundary(range, end, true).head;
  const head = end
    ? Math.min(visual, row.to)
    : Math.max(visual, row.contentFrom);
  view.dispatch({
    selection: extend
      ? EditorSelection.range(range.anchor, head)
      : EditorSelection.cursor(head, end ? -1 : 1),
    userEvent: "select",
    scrollIntoView: true,
  });
  return true;
}

function arrow(view: EditorView, forward: boolean): boolean {
  if (
    view.composing ||
    view.compositionStarted ||
    view.state.selection.ranges.length !== 1 ||
    !view.state.selection.main.empty
  )
    return false;
  const head = view.state.selection.main.head;
  const current = headingAt(view.state, head);
  if (!forward && current?.kind === "atx" && current.contentFrom === head) {
    view.dispatch({
      selection: EditorSelection.cursor(Math.max(0, current.lines[0].from - 1), -1),
      userEvent: "select",
      scrollIntoView: true,
    });
    return true;
  }
  const heading = forward ? current : headingAt(view.state, head - 1);
  if (!heading || heading.contentTo >= heading.to ||
      (forward ? heading.contentTo !== head : heading.to + 1 !== head)) return false;
  const next = forward
    ? Math.min(heading.to + 1, view.state.doc.length)
    : heading.contentTo;
  view.dispatch({
    selection: EditorSelection.cursor(next, forward ? 1 : -1),
    userEvent: "select",
    scrollIntoView: true,
  });
  return true;
}

function headingTabBody(view: EditorView): number | null {
  const { state } = view;
  const { empty, head } = state.selection.main;
  if (
    state.readOnly ||
    view.composing ||
    view.compositionStarted ||
    !empty ||
    state.selection.ranges.length !== 1
  )
    return null;
  const heading = headingAt(state, head);
  if (!heading || head < heading.contentFrom || head > heading.contentTo) return null;
  const tree = syntaxTree(state);
  let node = tree.resolveInner(head, head === heading.contentTo ? -1 : 1);
  while (node.parent?.parent) node = node.parent;
  return ordinaryInlineBodyAllowsCaret(state, tree, node, head)
    ? (heading.lines.find((line) => line.contentFrom <= head && head <= line.to)
        ?.contentFrom ?? null)
    : null;
}

function tab(view: EditorView): boolean {
  const bodyFrom = headingTabBody(view);
  if (bodyFrom === null) return false;
  const changes = bodyTabInsertion(
    view.state.doc,
    bodyFrom,
    view.state.selection.main.head,
  );
  view.dispatch({
    changes,
    selection: EditorSelection.cursor(changes.from + changes.insert.length),
    annotations: [Transaction.userEvent.of("input"), isolateHistory.of("full")],
    scrollIntoView: true,
  });
  return true;
}

function backspace(view: EditorView): boolean {
  if (
    view.composing ||
    view.compositionStarted ||
    view.state.readOnly ||
    view.state.selection.ranges.length !== 1 ||
    !view.state.selection.main.empty
  )
    return false;
  const head = view.state.selection.main.head;
  const bodyFrom = headingTabBody(view);
  const lastTab =
    bodyFrom === null
      ? null
      : removeLastLeadingBodyTab(view.state.doc, bodyFrom, head, "backward");
  if (lastTab) {
    view.dispatch({
      changes: lastTab.change,
      selection: EditorSelection.cursor(lastTab.caret),
      annotations: [
        Transaction.userEvent.of("delete.backward"),
        isolateHistory.of("full"),
      ],
      scrollIntoView: true,
    });
    return true;
  }
  const heading = headingAt(view.state, head);
  if (heading?.contentFrom !== head) return false;
  view.dispatch({
    changes: {
      from: heading.kind === "atx" ? heading.from : heading.contentTo,
      to: heading.kind === "atx" ? heading.prefixTo : heading.to,
    },
    selection: EditorSelection.cursor(
      heading.kind === "setext" && heading.quoted ? heading.contentFrom : heading.from,
    ),
    annotations: [
      Transaction.userEvent.of("delete.backward"),
      isolateHistory.of("full"),
    ],
    scrollIntoView: true,
  });
  return true;
}

export function createHeadingProjectionExtension(): Extension {
  return [
    sharedState,
    headingProjectionEnabled.of(true),
    compositionProjectionEnd,
    ViewPlugin.define(() => ({}), {
      eventObservers: {
        compositionstart(_event, view) {
          view.dispatch({ effects: setComposition.of(true) });
        },
        compositionend(_event, view) {
          const effect = setComposition.of(false);
          if (!deferCodeCompositionEnd(view, effect))
            deferCompositionProjectionEnd(view, effect);
        },
        blur(_event, view) {
          if (view.state.field(headingComposing))
            view.dispatch({ effects: setComposition.of(false) });
        },
      },
    }),
    searchableDecorations(headingState, (value) => value.decorations),
    Prec.highest(
      keymap.of([
        {
          key: "Home",
          run: (view) => boundary(view, false, false),
          shift: (view) => boundary(view, false, true),
        },
        {
          key: "End",
          run: (view) => boundary(view, true, false),
          shift: (view) => boundary(view, true, true),
        },
        { key: "ArrowRight", run: (view) => arrow(view, true) },
        { key: "ArrowLeft", run: (view) => arrow(view, false) },
        { key: "Tab", run: tab },
        { key: "Backspace", run: backspace },
      ]),
    ),
    EditorView.baseTheme({
      ".paraflow-heading-1": {
        fontSize: EDITOR_TYPOGRAPHY.headingSizes[0],
        fontWeight: "700",
        lineHeight: "1.3",
      },
      ".paraflow-heading-2": {
        fontSize: EDITOR_TYPOGRAPHY.headingSizes[1],
        fontWeight: "700",
        lineHeight: "1.3",
      },
      ".paraflow-heading-3": {
        fontSize: EDITOR_TYPOGRAPHY.headingSizes[2],
        fontWeight: "700",
        lineHeight: "1.3",
      },
      ".paraflow-heading-4": {
        fontSize: EDITOR_TYPOGRAPHY.headingSizes[3],
        fontWeight: "700",
        lineHeight: "1.3",
      },
      ".paraflow-heading-5": {
        fontSize: EDITOR_TYPOGRAPHY.headingSizes[4],
        fontWeight: "700",
        lineHeight: "1.3",
      },
      ".paraflow-heading-6": {
        fontSize: EDITOR_TYPOGRAPHY.headingSizes[5],
        fontWeight: "700",
        lineHeight: "1.3",
      },
      ".paraflow-heading-draft-prefix": { opacity: "0.55" },
    }),
  ];
}
