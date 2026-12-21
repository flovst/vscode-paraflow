import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import {
  MapMode,
  EditorSelection,
  EditorState,
  Facet,
  StateEffect,
  StateField,
  Transaction,
  type Extension,
} from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { externalSyntaxRanges } from "../../markdownContext";
import { createContainerSource } from "../../containerSource";
import { listContext } from "./context";
import type { ListItem, ListModel, SourceRange } from "./model";
import { parseMarkerPrefix } from "./prefix";
import { indexExternalSyntax, isListNode, listSyntaxItems } from "./syntax";
import { listNavigationComposing } from "./navigation";

export function listFoldRange(
  model: ListModel,
  ownerFrom: number,
): SourceRange | null {
  const item = model.items.find(
    (entry) => entry.prefix.full.from === ownerFrom,
  );
  return item ? listItemFoldRange(model, item) : null;
}

export function listItemFoldRange(
  model: ListModel,
  item: ListItem,
): SourceRange | null {
  const from = model.source.line(item.lineNumber).to;
  return item.owned.to > from ? { from, to: item.owned.to } : null;
}

export const toggleListFold = StateEffect.define<number>({
  map: (anchor, changes) =>
    changes.mapPos(anchor, 1, MapMode.TrackDel) ?? undefined,
});

export const clearListFolds = StateEffect.define<null>();

const liveFolding = Facet.define<boolean, boolean>({
  combine: (values) => values.some(Boolean),
});

interface FoldAnchor {
  readonly ownerFrom: number;
  readonly marker: SourceRange;
}

interface FoldState {
  readonly records: readonly FoldAnchor[];
  readonly anchors: readonly number[];
  readonly pending: boolean;
}

function foldState(records: readonly FoldAnchor[], pending = false): FoldState {
  return {
    records,
    anchors: records.map((record) => record.ownerFrom),
    pending,
  };
}

function validAnchors(
  state: EditorState,
  records: readonly FoldAnchor[],
): FoldState {
  if (!records.length) return foldState(records);
  const context = listContext(state);
  if (context)
    return foldState(
      records.flatMap((record) => {
        const owner = context.model.items.find(
          (item) =>
            item.prefix.full.from + item.prefix.indentText.length ===
            record.marker.from,
        );
        return owner &&
          record.marker.from + owner.prefix.markerText.length ===
            record.marker.to &&
          listFoldRange(context.model, owner.prefix.full.from)
          ? [{ ...record, ownerFrom: owner.prefix.full.from }]
          : [];
      }),
    );

  // Source has no ListModel. Validate only the syntax needed by existing owners.
  const through = Math.max(
    ...records.map((record) =>
      Math.min(state.doc.length, state.doc.lineAt(record.marker.from).to + 1),
    ),
  );
  const tree = ensureSyntaxTree(state, through, 50);
  if (!tree) return foldState(records, true);
  const excluded = externalSyntaxRanges(state, tree, through);
  const containers = createContainerSource(
    state.doc,
    tree,
    Math.max(
      ...records.map(
        (record) =>
          state.doc.line(
            Math.min(
              state.doc.lines,
              state.doc.lineAt(record.marker.from).number + 2,
            ),
          ).to,
      ),
    ),
  );
  const owners = listSyntaxItems(
    state.doc,
    tree,
    indexExternalSyntax(excluded),
    containers,
    through,
  );
  return foldState(
    records.flatMap((record) => {
      const markerFrom = record.marker.from;
      const markerTo = record.marker.to;
      const line = state.doc.lineAt(markerFrom);
      const owner = owners.find((entry) => {
        const marker = entry.node.getChild("ListMark")!;
        return marker.from === markerFrom && marker.to === markerTo;
      });
      if (!owner) return [];
      const item = owner.node;
      const origin = owner.prefix.full.from;
      if (
        line.number + 2 <= state.doc.lines &&
        [line.number + 1, line.number + 2].every((number) => {
          const blank = state.doc.line(number);
          return (
            state.doc.sliceString(
              containers.listOrigin(item, blank),
              blank.to,
            ) === ""
          );
        })
      ) {
        const firstBlank = state.doc.line(line.number + 1);
        const secondBlank = state.doc.line(line.number + 2);
        let opaque = excluded.some(
          (range) =>
            range.from <= secondBlank.to && firstBlank.from <= range.to,
        );
        for (
          let child = item.firstChild;
          child && !opaque;
          child = child.nextSibling
        )
          if (
            child.name !== "ListMark" &&
            child.name !== "QuoteMark" &&
            child.name !== "Paragraph" &&
            child.name !== "Task" &&
            !isListNode(child) &&
            child.from <= secondBlank.to &&
            firstBlank.from <= child.to
          )
            opaque = true;
        if (!opaque) return [];
      }
      return item.to > line.to ||
        (item.to === tree.length && tree.length < state.doc.length)
        ? [{ ...record, ownerFrom: origin }]
        : [];
    }),
  );
}

const foldedListAnchors = StateField.define<FoldState>({
  create: () => foldState([]),
  update(value, transaction) {
    if (transaction.effects.some((effect) => effect.is(clearListFolds)))
      return foldState([]);
    const toggles = transaction.effects.filter((effect) =>
      effect.is(toggleListFold),
    );
    if (!value.records.length && !toggles.length) return value;
    if (
      !transaction.docChanged &&
      !transaction.reconfigured &&
      !toggles.length &&
      !value.pending &&
      (!value.anchors.length ||
        (listContext(transaction.startState) ===
          listContext(transaction.state) &&
          syntaxTree(transaction.startState) === syntaxTree(transaction.state)))
    )
      return value;
    const next = transaction.docChanged
      ? value.records.flatMap((record) => {
          const { from: markerFrom, to: markerTo } = record.marker;
          let deleted = false;
          transaction.changes.iterChangedRanges((from, to) => {
            if (from < to && from < markerTo && markerFrom < to) deleted = true;
          });
          if (deleted) return [];
          const mapped = transaction.changes.mapPos(
            markerFrom,
            1,
            MapMode.TrackDel,
          );
          if (mapped === null) return [];
          const oldLine = transaction.startState.doc.lineAt(record.ownerFrom);
          return [
            {
              ownerFrom:
                oldLine.from === record.ownerFrom
                  ? transaction.newDoc.lineAt(mapped).from
                  : transaction.changes.mapPos(record.ownerFrom, -1),
              marker: {
                from: mapped,
                to: transaction.changes.mapPos(markerTo, -1),
              },
            },
          ];
        })
      : [...value.records];
    for (const toggle of toggles) {
      const index = next.findIndex(
        (record) => record.ownerFrom === toggle.value,
      );
      if (index < 0) {
        const line = transaction.newDoc.lineAt(toggle.value);
        const prefix = parseMarkerPrefix(
          transaction.newDoc.sliceString(toggle.value, line.to),
          toggle.value,
        );
        if (prefix) {
          const from = toggle.value + prefix.indentText.length;
          next.push({
            ownerFrom: toggle.value,
            marker: { from, to: from + prefix.markerText.length },
          });
        }
      } else next.splice(index, 1);
    }
    return validAnchors(transaction.state, next);
  },
});

export function listFoldAnchors(state: EditorState): readonly number[] {
  return state.field(foldedListAnchors).anchors;
}

export function createListFoldingCommonExtension(): Extension {
  return [
    foldedListAnchors,
    EditorState.transactionFilter.of((transaction) => {
      if (!transaction.state.facet(liveFolding)) return transaction;
      const context = listContext(transaction.state);
      if (!context) return transaction;
      const obscuring = listFoldAnchors(transaction.state).filter((anchor) => {
        const range = listFoldRange(context.model, anchor);
        return (
          range &&
          transaction.newSelection.ranges.some(
            (selection) =>
              inside(range, selection.anchor, selection.empty) ||
              inside(range, selection.head, selection.empty),
          )
        );
      });
      return obscuring.length
        ? [
            transaction,
            {
              effects: obscuring.map((anchor) => toggleListFold.of(anchor)),
              sequential: true,
            },
          ]
        : transaction;
    }),
  ];
}

function inside(range: SourceRange, position: number, caret: boolean): boolean {
  return (
    range.from < position &&
    (position < range.to || (caret && position === range.to))
  );
}

export function runListFoldToggle(
  view: EditorView,
  ownerFrom: number,
): boolean {
  if (
    view.composing ||
    view.compositionStarted ||
    listNavigationComposing(view.state)
  )
    return false;
  const context = listContext(view.state);
  const range = context && listFoldRange(context.model, ownerFrom);
  if (!context || !range) return false;
  const collapsing = !listFoldAnchors(view.state).includes(ownerFrom);
  const selection = collapsing
    ? EditorSelection.create(
        view.state.selection.ranges.map((selection) =>
          inside(range, selection.anchor, selection.empty) ||
          inside(range, selection.head, selection.empty)
            ? EditorSelection.cursor(range.from)
            : selection,
        ),
        view.state.selection.mainIndex,
      )
    : view.state.selection;
  view.dispatch({
    effects: toggleListFold.of(ownerFrom),
    selection,
    annotations: Transaction.addToHistory.of(false),
  });
  return true;
}

function foldDecorations(state: EditorState): DecorationSet {
  const context = listContext(state);
  if (!context) return Decoration.none;
  const ranges = listFoldAnchors(state)
    .flatMap((anchor) => {
      const range = listFoldRange(context.model, anchor);
      return range ? [range] : [];
    })
    .sort((left, right) => left.from - right.from || right.to - left.to);
  let through = -1;
  return Decoration.set(
    ranges.flatMap((range) => {
      if (range.to <= through) return [];
      through = range.to;
      return [
        Decoration.replace({
          block: true,
          inclusiveStart: false,
          inclusiveEnd: true,
        }).range(range.from, range.to),
      ];
    }),
  );
}

const foldedListDecorations = StateField.define<DecorationSet>({
  create: foldDecorations,
  update(value, transaction) {
    return transaction.docChanged ||
      transaction.reconfigured ||
      listContext(transaction.startState) !== listContext(transaction.state) ||
      listFoldAnchors(transaction.startState) !==
        listFoldAnchors(transaction.state)
      ? foldDecorations(transaction.state)
      : value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

export function createListFoldingLiveExtension(): Extension {
  return [liveFolding.of(true), foldedListDecorations];
}
