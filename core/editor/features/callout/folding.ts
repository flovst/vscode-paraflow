import {
  EditorSelection,
  Facet,
  MapMode,
  StateEffect,
  StateField,
  Transaction,
  type EditorState,
  type Extension,
  type SelectionRange,
} from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { listContext } from "../structuredList/context";
import { listFoldAnchors, listFoldRange } from "../structuredList/folding";
import { listNavigationComposing } from "../structuredList/navigation";
import { quoteComposing, quoteLiveEnabled } from "../quote/draft";
import { calloutContext } from "./context";
import type {
  CalloutRange,
  CalloutSource,
  CalloutSourceIndex,
} from "./sourceModel";

interface FoldRecord {
  readonly prefix: CalloutRange;
  readonly marker: CalloutRange;
  readonly value: string;
  readonly collapsed: boolean;
}
interface FoldState {
  readonly records: readonly FoldRecord[];
  readonly pending: boolean;
}

const liveFolding = Facet.define<boolean, boolean>({
  combine: (values) => values.some(Boolean),
});
export const clearCalloutFolds = StateEffect.define<null>();
const setFold = StateEffect.define<{
  readonly headerFrom: number;
  readonly collapsed: boolean;
}>();

export function calloutFoldRange(callout: CalloutSource): CalloutRange | null {
  const from = callout.headerLine.to;
  return callout.syntax.to > from ? { from, to: callout.syntax.to } : null;
}

function intersects(body: CalloutRange, selection: SelectionRange): boolean {
  const hidden = (position: number) =>
    body.from < position && position <= body.to;
  return (
    hidden(selection.anchor) ||
    hidden(selection.head) ||
    (!selection.empty && selection.from < body.to && selection.to > body.from)
  );
}

function reconcile(
  state: EditorState,
  records: readonly FoldRecord[],
): FoldState {
  const index = calloutContext(state);
  if (!index) return { records, pending: true };
  return {
    pending: false,
    records: index.callouts.flatMap((callout) => {
      const header = callout.header;
      if (!header?.fold) return [];
      const value = state.doc.sliceString(header.fold.from, header.fold.to);
      const record = records.find(
        (record) =>
          record.prefix.from === header.syntax.from &&
          record.prefix.to === header.syntax.from + 2 &&
          record.marker.from === header.fold!.from &&
          record.marker.to === header.fold!.to &&
          record.value === value,
      );
      return [
        record ?? {
          prefix: { from: header.syntax.from, to: header.syntax.from + 2 },
          marker: header.fold,
          value,
          collapsed: value === "-",
        },
      ];
    }),
  };
}

function reveal(state: EditorState, value: FoldState): FoldState {
  if (value.pending || !state.facet(liveFolding)) return value;
  const index = calloutContext(state);
  if (!index) return value;
  return {
    pending: false,
    records: value.records.map((record) => {
      if (!record.collapsed) return record;
      const callout = index.callouts.find(
        (callout) => callout.header?.syntax.from === record.prefix.from,
      )!;
      const body = calloutFoldRange(callout);
      return body &&
        state.selection.ranges.some((selection) => intersects(body, selection))
        ? { ...record, collapsed: false }
        : record;
    }),
  };
}

const folds = StateField.define<FoldState>({
  create: (state) => reveal(state, reconcile(state, [])),
  update(value, tr) {
    let next: readonly FoldRecord[] = tr.effects.some((effect) =>
      effect.is(clearCalloutFolds),
    )
      ? []
      : value.records;
    if (tr.docChanged)
      next = next.flatMap((record) => {
        let destroyed = false;
        tr.changes.iterChangedRanges((from, to) => {
          if (
            from < to
              ? [record.prefix, record.marker].some(
                  (range) => from < range.to && range.from < to,
                )
              : record.prefix.from < from && from < record.prefix.to
          )
            destroyed = true;
        });
        if (destroyed) return [];
        const prefixFrom = tr.changes.mapPos(
          record.prefix.from,
          1,
          MapMode.TrackDel,
        );
        const markerFrom = tr.changes.mapPos(
          record.marker.from,
          1,
          MapMode.TrackDel,
        );
        return prefixFrom === null || markerFrom === null
          ? []
          : [
              {
                ...record,
                prefix: {
                  from: prefixFrom,
                  to: tr.changes.mapPos(record.prefix.to, -1),
                },
                marker: {
                  from: markerFrom,
                  to: tr.changes.mapPos(record.marker.to, -1),
                },
              },
            ];
      });
    const reconciled = reconcile(tr.state, next);
    next = reconciled.records;
    for (const effect of tr.effects)
      if (effect.is(setFold))
        next = next.map((record) =>
          record.prefix.from === effect.value.headerFrom
            ? { ...record, collapsed: effect.value.collapsed }
            : record,
        );
    return reveal(tr.state, { ...reconciled, records: next });
  },
});

export function calloutFolded(state: EditorState, headerFrom: number): boolean {
  return state
    .field(folds)
    .records.some(
      (record) => record.prefix.from === headerFrom && record.collapsed,
    );
}

export function calloutHiddenRanges(
  state: EditorState,
): readonly CalloutRange[] {
  if (!state.facet(liveFolding) || state.field(folds).pending) return [];
  const index = calloutContext(state);
  if (!index) return [];
  const lists = listContext(state);
  const listRanges = lists
    ? listFoldAnchors(state).flatMap((anchor) => {
        const range = listFoldRange(lists.model, anchor);
        return range ? [range] : [];
      })
    : [];
  const ranges = index.callouts
    .flatMap((callout) => {
      const body =
        callout.header &&
        calloutFolded(state, callout.header.syntax.from) &&
        calloutFoldRange(callout);
      return body &&
        !listRanges.some((list) => list.from <= body.from && body.to <= list.to)
        ? [body]
        : [];
    })
    .sort((a, b) => a.from - b.from || b.to - a.to);
  let through = -1;
  return ranges.filter((range) => {
    if (range.to <= through) return false;
    through = range.to;
    return true;
  });
}

export function calloutFoldingChanged(
  before: EditorState,
  after: EditorState,
): boolean {
  if (before.facet(liveFolding) !== after.facet(liveFolding)) return true;
  const old = before.field(folds, false);
  const next = after.field(folds, false);
  if (old === next) return false;
  return (
    !old ||
    !next ||
    old.pending !== next.pending ||
    old.records.length !== next.records.length ||
    old.records.some((record, index) => record !== next.records[index])
  );
}

export function runCalloutFoldToggle(
  view: EditorView,
  index: CalloutSourceIndex,
  callout: number,
): boolean {
  const state = view.state;
  if (
    !state.facet(liveFolding) ||
    view.composing ||
    view.compositionStarted ||
    listNavigationComposing(state) ||
    (state.facet(quoteLiveEnabled) && quoteComposing(state)) ||
    calloutContext(state) !== index
  )
    return false;
  const owner = index.callouts[callout];
  if (!owner?.header?.fold) return false;
  const body = calloutFoldRange(owner);
  if (!body) return false;
  const headerFrom = owner.header.syntax.from;
  const collapsed = !calloutFolded(state, headerFrom);
  const selection = collapsed
    ? EditorSelection.create(
        state.selection.ranges.map((range) =>
          intersects(body, range)
            ? EditorSelection.cursor(owner.header!.title.to)
            : range,
        ),
        state.selection.mainIndex,
      )
    : state.selection;
  const tr = state.update({
    ...(selection.eq(state.selection, true) ? {} : { selection }),
    effects: setFold.of({ headerFrom, collapsed }),
    annotations: Transaction.addToHistory.of(false),
  });
  if (
    tr.docChanged ||
    !tr.newSelection.eq(selection, true) ||
    calloutFolded(tr.state, headerFrom) !== collapsed ||
    tr.annotation(Transaction.addToHistory) !== false
  )
    return false;
  view.dispatch(tr);
  return (
    view.state.doc.eq(state.doc) &&
    view.state.selection.eq(selection, true) &&
    calloutFolded(view.state, headerFrom) === collapsed
  );
}

export function createCalloutFoldingCommonExtension(): Extension {
  return folds;
}

export function createCalloutFoldingLiveExtension(): Extension {
  return liveFolding.of(true);
}
