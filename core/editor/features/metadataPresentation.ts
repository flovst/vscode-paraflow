import {
  Prec,
  EditorState,
  StateField,
  Transaction,
  type Range,
  type Text,
} from "@codemirror/state";
import { Decoration, EditorView, keymap } from "@codemirror/view";
import { isMap, isNode, isScalar, parseDocument } from "yaml";
import { nonBodyText } from "../blockDisplay";
import { editorContentOptions } from "../contentOptions";
import { ownsEditorInputTarget } from "../interaction/exactPaste";
import { documentFrontmatter } from "../markdownContext";
import { CODE_FONT_FAMILY } from "../themes/documentThemes";

const line = Decoration.line({ class: "paraflow-metadata-line" });
const firstLine = Decoration.line({
  class: "paraflow-metadata-first",
});
const lastLine = Decoration.line({
  class: "paraflow-metadata-last",
});
const fenceLine = Decoration.line({ class: "paraflow-metadata-fence" });
const fenceSource = Decoration.replace({});
const wholeMetadataSource = Decoration.replace({
  block: true,
  inclusiveStart: true,
  inclusiveEnd: false,
});

function managedMetadataRange(
  doc: Text,
  openingTo: number,
  closingFrom: number,
  closingTo: number,
) {
  const start = openingTo + 1;
  const yaml = parseDocument(doc.sliceString(start, closingFrom), {
    prettyErrors: false,
    keepSourceTokens: true,
  });
  if (yaml.errors.length || !isMap(yaml.contents)) return null;
  const items = yaml.contents.items;
  const index = items.findIndex(
    ({ key }) => isScalar(key) && key.value === "paraflow",
  );
  const pair = items[index];
  if (!pair || !isScalar(pair.key) || !pair.key.range) return null;
  const [keyStart, keyEnd] = pair.key.range;
  const valueEnd = isNode(pair.value) ? pair.value.range?.[1] : undefined;
  const end = valueEnd ?? keyEnd;
  if (
    yaml.contents.flow &&
    (items.length > 1 || yaml.contents.comment || yaml.contents.commentBefore)
  ) {
    const preceding = pair.srcToken?.start.find(
      (token) => token.type === "comma",
    );
    const following = items[index + 1]?.srcToken?.start.find(
      (token) => token.type === "comma",
    );
    return {
      from: start + (preceding?.offset ?? keyStart),
      to: start + (!preceding && following ? following.offset + 1 : end),
    };
  }
  const [fieldStart, fieldEnd] = yaml.contents.flow
    ? yaml.contents.range!
    : [keyStart, end];
  const from = doc.lineAt(start + fieldStart).from;
  const to = Math.min(closingFrom, doc.lineAt(start + fieldEnd - 1).to + 1);
  const onlyManagedField = !(
    doc.sliceString(start, from) + doc.sliceString(to, closingFrom)
  ).trim();
  return onlyManagedField
    ? { from: 0, to: Math.min(doc.length, closingTo + 1) }
    : { from, to };
}

function readHiddenMetadata(state: EditorState) {
  if (!state.facet(editorContentOptions).hideManagedMetadata)
    return { end: 0, range: null };
  const doc = state.doc;
  const fm = documentFrontmatter(doc);
  if (!fm?.closed) return { end: fm?.to ?? doc.line(1).to, range: null };
  return {
    end: fm.to,
    range: managedMetadataRange(
      doc,
      doc.line(1).to,
      doc.lineAt(fm.to).from,
      fm.to,
    ),
  };
}

const hiddenMetadata = StateField.define<ReturnType<typeof readHiddenMetadata>>(
  {
    create: readHiddenMetadata,
    update(previous, tr) {
      if (
        tr.startState.facet(editorContentOptions).hideManagedMetadata !==
        tr.state.facet(editorContentOptions).hideManagedMetadata
      )
        return readHiddenMetadata(tr.state);
      if (
        !tr.docChanged ||
        !tr.state.facet(editorContentOptions).hideManagedMetadata
      )
        return previous;
      let touchesMetadata = false;
      tr.changes.iterChangedRanges((from) => {
        if (from <= previous.end) touchesMetadata = true;
      });
      return touchesMetadata ? readHiddenMetadata(tr.state) : previous;
    },
    provide: (field) =>
      EditorView.decorations.from(field, ({ range }) =>
        range
          ? Decoration.set([
              range.from === 0
                ? wholeMetadataSource.range(range.from, range.to)
                : fenceSource.range(range.from, range.to),
            ])
          : Decoration.none,
      ),
  },
);

export function hidesWholeFrontmatter(state: EditorState): boolean {
  return state.field(hiddenMetadata, false)?.range?.from === 0;
}

export const hideManagedMetadata = [
  hiddenMetadata,
  EditorView.atomicRanges.computeN([hiddenMetadata], (state) =>
    state.field(hiddenMetadata).range ? [() => hiddenRanges(state)] : [],
  ),
  EditorState.transactionFilter.of((original) => {
    const tr = protectHiddenMetadata(original);
    const range = tr.state.field(hiddenMetadata, false)?.range;
    const selection = tr.newSelection.main;
    if (
      !range ||
      !selection.empty ||
      tr.newSelection.ranges.length !== 1 ||
      selection.head < range.from ||
      selection.head >= range.to ||
      (!tr.selection && !tr.reconfigured)
    )
      return tr;
    const backwards = selection.head < tr.startState.selection.main.head;
    const head = backwards && range.from > 0 ? range.from - 1 : range.to;
    return [tr, { selection: { anchor: head }, sequential: true }];
  }),
];

function protectHiddenMetadata(tr: Transaction): Transaction {
  const range = tr.startState.field(hiddenMetadata).range;
  if (
    !range ||
    !tr.docChanged ||
    !tr.annotation(Transaction.userEvent) ||
    tr.isUserEvent("undo") ||
    tr.isUserEvent("redo")
  )
    return tr;
  const corrections: { from: number; to: number; insert: Text }[] = [];
  tr.changes.iterChanges((from, to, newFrom, newTo) => {
    const overlaps =
      from === to
        ? range.from <= from && from < range.to
        : from < range.to && to > range.from;
    if (overlaps)
      corrections.push({
        from: newFrom,
        to: newTo,
        insert: tr.startState.doc.slice(from, to),
      });
  }, true);
  return corrections.length
    ? tr.startState.update(tr, {
        changes: corrections,
        sequential: true,
        filter: false,
      })
    : tr;
}

function hiddenRanges(state: EditorState) {
  const range = state.field(hiddenMetadata).range;
  return range
    ? Decoration.set([fenceSource.range(range.from, range.to)])
    : Decoration.none;
}

function readMetadata(doc: Text, hidden: { from: number; to: number } | null) {
  const range = documentFrontmatter(doc);
  const end = range?.to ?? doc.line(1).to;
  if (!range?.closed) {
    return { end, closed: false, decoration: Decoration.none };
  }
  const opening = doc.line(1);
  const closing = doc.lineAt(range.to);
  if (hidden?.from === 0)
    return { end, closed: true, decoration: Decoration.none };
  const fences = [
    fenceSource.range(opening.from, opening.to),
    fenceSource.range(closing.from, closing.to),
  ];
  const decorations: Range<Decoration>[] = [
    ...fences,
    fenceLine.range(opening.from),
    fenceLine.range(closing.from),
  ];
  const rows = [];
  for (let number = 2; number < closing.number; number++) {
    const row = doc.line(number);
    if (!hidden || row.from < hidden.from || row.from >= hidden.to) rows.push(row);
  }
  for (const row of rows) {
    decorations.push(line.range(row.from));
    if (row.length) decorations.push(nonBodyText.range(row.from, row.to));
    if (row === rows[0]) decorations.push(firstLine.range(row.from));
    if (row === rows.at(-1)) decorations.push(lastLine.range(row.from));
  }
  return {
    end,
    closed: true,
    decoration: Decoration.set(decorations, true),
  };
}

const metadata = StateField.define<ReturnType<typeof readMetadata>>({
  create: (state) => readMetadata(state.doc, state.field(hiddenMetadata).range),
  update(previous, transaction) {
    const hidden = transaction.state.field(hiddenMetadata);
    if (hidden !== transaction.startState.field(hiddenMetadata))
      return readMetadata(transaction.state.doc, hidden.range);
    if (!transaction.docChanged) return previous;
    let touchesMetadata = false;
    transaction.changes.iterChangedRanges((from) => {
      if (from <= previous.end) touchesMetadata = true;
    });
    return touchesMetadata
      ? readMetadata(transaction.state.doc, hidden.range)
      : previous;
  },
  provide: (field) =>
    EditorView.decorations.from(field, (value) => value.decoration),
});

export function normalizeMetadataCaret(
  state: EditorState,
  position: number,
  direction: number,
): number {
  const hidden = state.field(hiddenMetadata, false)?.range;
  if (hidden && hidden.from <= position && position < hidden.to)
    return direction < 0 && hidden.from > 0 ? hidden.from - 1 : hidden.to;
  const value = state.field(metadata, false);
  if (!value?.closed || position > value.end) return position;
  const closing = state.doc.lineAt(value.end);
  const first = state.doc.line(2);
  if (closing.number === 2) {
    if (position < value.end || value.end < state.doc.length)
      return Math.min(value.end + 1, state.doc.length);
    return position;
  }
  if (position < first.from) return first.from;
  if (position < closing.from) return position;
  return direction > 0 && closing.to < state.doc.length
    ? closing.to + 1
    : state.doc.line(closing.number - 1).to;
}

function protectsMetadataFence(view: EditorView, side: -1 | 1): boolean {
  const { state } = view;
  const { main, ranges } = state.selection;
  if (!main.empty || ranges.length !== 1 || view.composing) return false;
  const neighbor = main.head + side;
  return (
    neighbor >= 0 &&
    neighbor <= state.doc.length &&
    normalizeMetadataCaret(state, neighbor, -1) !== neighbor
  );
}

function placeEditableCaret(event: Event, view: EditorView): void {
  const { main, ranges } = view.state.selection;
  if (
    !main.empty ||
    ranges.length !== 1 ||
    view.compositionStarted ||
    view.state.readOnly ||
    !ownsEditorInputTarget(view, event.target)
  )
    return;
  const head = normalizeMetadataCaret(view.state, main.head, 1);
  if (head !== main.head)
    view.dispatch({ selection: { anchor: head }, userEvent: "select" });
}

export const metadataPresentation = [
  metadata,
  EditorView.domEventObservers({
    keydown(event, view) {
      const { altKey, ctrlKey, key, metaKey } = event as KeyboardEvent;
      if (
        !ctrlKey &&
        !metaKey &&
        !altKey &&
        (key.length === 1 ||
          ["Backspace", "Delete", "Enter", "Tab", "Process"].includes(key))
      )
        placeEditableCaret(event, view);
    },
    compositionstart: placeEditableCaret,
    beforeinput: placeEditableCaret,
    paste: placeEditableCaret,
  }),
  Prec.high(
    keymap.of([
      { key: "Backspace", run: (view) => protectsMetadataFence(view, -1) },
      { key: "Delete", run: (view) => protectsMetadataFence(view, 1) },
    ]),
  ),
  EditorView.baseTheme({
    ".cm-line.paraflow-metadata-fence": {
      height: "0",
      minHeight: "0",
      lineHeight: "0",
      paddingBlock: "0",
      overflow: "hidden",
    },
    ".cm-line.paraflow-metadata-line": {
      boxSizing: "border-box",
      paddingInline: "var(--paraflow-metadata-padding, .9rem)",
      backgroundColor:
        "var(--paraflow-code-background, color-mix(in srgb, currentColor 5%, transparent))",
      color: "var(--paraflow-secondary, GrayText)",
      fontFamily: `var(--paraflow-code-font, ${CODE_FONT_FAMILY})`,
      fontSize: ".9em",
      lineHeight: "1.375",
      textAlign: "start",
    },
    ".cm-line.paraflow-metadata-first": {
      paddingBlockStart: ".85rem",
      borderStartStartRadius: "4px",
      borderStartEndRadius: "4px",
    },
    ".cm-line.paraflow-metadata-last": {
      paddingBlockEnd: ".85rem",
      marginBlockEnd: "var(--paraflow-metadata-gap, 0px)",
      borderEndStartRadius: "4px",
      borderEndEndRadius: "4px",
    },
  }),
];
