import { ensureSyntaxTree } from "@codemirror/language";
import { createContainerSource } from "../../containerSource";
import { externalSyntaxRanges } from "../../markdownContext";
import { indexExternalSyntax, listSyntaxItems } from "../structuredList/syntax";
import { invertedEffects } from "@codemirror/commands";
import {
  Facet,
  MapMode,
  StateEffect,
  StateField,
  Transaction,
  type ChangeDesc,
  type EditorState,
  type Extension,
} from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { listContext, listBodyRowAt } from "../structuredList/context";
import { listOwnerExists } from "../structuredList/state";
import type { ListBodyRow } from "../structuredList/model";
import { paragraphRuns } from "../paragraph";
import { quoteBodyRowAt, quoteContext } from "./context";
import {
  quoteOwnerExists,
  quoteSourcePathSurvives,
  quoteSourceMarkerSurvives,
} from "./state";
import type { QuoteSourceRange } from "./model";
import { deferCodeCompositionEnd } from "../codeBlock/composition";
import {
  compositionProjectionEnd,
  deferCompositionProjectionEnd,
} from "../../interaction/compositionProjectionEnd";

export interface QuoteDraft {
  readonly markerFrom: number;
  readonly owner:
    | { readonly kind: "quote"; readonly from: number }
    | {
        readonly kind: "list";
        readonly from: number;
        readonly bodyKind: ListBodyRow["kind"];
      }
    | null;
}

export const quoteLiveEnabled = Facet.define<boolean, boolean>({
  combine: (values) => values.some(Boolean),
});
export const clearQuoteDraft = StateEffect.define<null>();
const setComposition = StateEffect.define<boolean>();
export const quoteCompositionBlur = StateEffect.define<null>();
const composing = StateField.define<boolean>({
  create: () => false,
  update(value, transaction) {
    if (transaction.reconfigured) return false;
    for (const effect of transaction.effects) {
      if (effect.is(quoteCompositionBlur)) value = false;
      if (effect.is(setComposition)) value = effect.value;
    }
    return value;
  },
});

export function quoteComposing(state: EditorState): boolean {
  return state.field(composing);
}

interface QuoteDraftState {
  readonly draft: QuoteDraft;
  readonly ownerMarker: QuoteSourceRange | null;
}

function mapDraft(
  value: QuoteDraftState | null,
  changes: ChangeDesc,
): QuoteDraftState | null {
  if (!value) return null;
  const markerFrom = changes.mapPos(
    value.draft.markerFrom,
    1,
    MapMode.TrackAfter,
  );
  if (
    markerFrom === null ||
    (value.ownerMarker &&
      !quoteSourceMarkerSurvives(changes, value.ownerMarker))
  )
    return null;
  const ownerMarker = value.ownerMarker
    ? {
        from: changes.mapPos(value.ownerMarker.from, 1),
        to: changes.mapPos(value.ownerMarker.to, -1),
      }
    : null;
  const owner = value.draft.owner;
  return {
    draft: {
      markerFrom,
      owner:
        owner === null
          ? null
          : {
              ...owner,
              from:
                owner.kind === "quote"
                  ? ownerMarker!.from
                  : changes.mapPos(owner.from, -1),
            },
    },
    ownerMarker,
  };
}

function locateOwner(
  state: EditorState,
  value: QuoteDraftState,
): QuoteDraftState | null {
  const owner = value.draft.owner;
  if (owner?.kind !== "list") return value;
  const marker = value.ownerMarker!;
  const through = state.doc.lineAt(marker.from).to;
  const tree = ensureSyntaxTree(state, through, 50);
  if (!tree) return value;
  const containers = createContainerSource(state.doc, tree, through);
  const ownerFact = listSyntaxItems(
    state.doc,
    tree,
    indexExternalSyntax(externalSyntaxRanges(state, tree, through)),
    containers,
    through,
  ).find((fact) => {
    const token = fact.node.getChild("ListMark")!;
    return token.from === marker.from && token.to === marker.to;
  });
  return ownerFact
    ? {
        ...value,
        draft: {
          ...value.draft,
          owner: { ...owner, from: ownerFact.prefix.full.from },
        },
      }
    : null;
}

const restoreDraft = StateEffect.define<QuoteDraftState | null>({
  map: mapDraft,
});
const draftState = StateField.define<QuoteDraftState | null>({
  create: () => null,
  update(value, transaction) {
    if (transaction.effects.some((effect) => effect.is(clearQuoteDraft)))
      return null;
    const restored = transaction.effects
      .filter((effect) => effect.is(restoreDraft))
      .at(-1);
    if (restored)
      return restored.value && locateOwner(transaction.state, restored.value);
    if (!transaction.docChanged) return value;
    if (value) {
      const mappedState = mapDraft(value, transaction.changes);
      const located =
        mappedState && locateOwner(transaction.state, mappedState);
      const mapped = located?.draft;
      if (
        !mapped ||
        !quoteSourcePathSurvives(
          transaction.startState,
          value.draft.markerFrom + 1,
          transaction.changes,
        ) ||
        transaction.newDoc.sliceString(
          mapped.markerFrom,
          mapped.markerFrom + 1,
        ) !== ">" ||
        !quoteOwnerExists(transaction.state, mapped.markerFrom) ||
        (mapped.owner !== null &&
          !(mapped.owner.kind === "quote" ? quoteOwnerExists : listOwnerExists)(
            transaction.state,
            mapped.owner.from,
          ))
      )
        return null;
      const line = transaction.newDoc.lineAt(mapped.markerFrom);
      return /[ \t]/.test(
        transaction.newDoc.sliceString(mapped.markerFrom + 1, line.to),
      )
        ? null
        : located;
    }
    const start = transaction.startState;
    if (
      !transaction.docChanged ||
      transaction.annotation(Transaction.userEvent) !== "input.type" ||
      !start.facet(quoteLiveEnabled) ||
      start.readOnly ||
      quoteComposing(start) ||
      start.selection.ranges.length !== 1 ||
      !start.selection.main.empty
    )
      return null;
    const position = start.selection.main.head;
    let markerFrom: number | null = null;
    let changes = 0;
    transaction.changes.iterChanges((from, to, fromB, _toB, inserted) => {
      changes += 1;
      if (from === position && to === position && inserted.toString() === ">")
        markerFrom = fromB;
    });
    if (changes !== 1 || markerFrom === null) return null;
    const context = quoteContext(start);
    if (!context) return null;
    const row = quoteBodyRowAt(context, position);
    if (row && row.bodyFrom === position && row.line.to === position) {
      const from = context.model.quotes[row.quote].syntax.from;
      return {
        draft: { markerFrom, owner: { kind: "quote", from } },
        ownerMarker: { from, to: from + 1 },
      };
    }
    const list = listContext(start);
    const listRow = list && listBodyRowAt(list, position);
    if (
      listRow &&
      listRow.body.from === position &&
      listRow.body.to === position
    ) {
      const item = list!.model.items[listRow.item];
      const from = item.prefix.full.from + item.prefix.indentText.length;
      return {
        draft: {
          markerFrom,
          owner: {
            kind: "list",
            from: item.prefix.full.from,
            bodyKind: listRow.kind,
          },
        },
        ownerMarker: { from, to: from + item.prefix.markerText.length },
      };
    }
    if (
      start.doc.lineAt(position).text === "" &&
      paragraphRuns(start).some((run) => run.editableAnchors.includes(position))
    )
      return { draft: { markerFrom, owner: null }, ownerMarker: null };
    return null;
  },
});

export function quoteDraftAt(state: EditorState): QuoteDraft | null {
  return state.field(draftState, false)?.draft ?? null;
}

const common: Extension = [
  composing,
  draftState,
  invertedEffects.of((transaction) =>
    transaction.docChanged
      ? [restoreDraft.of(transaction.startState.field(draftState))]
      : [],
  ),
];

export function createQuoteDraftStateExtension(): Extension {
  return common;
}

export function createQuoteDraftLiveExtension(): Extension {
  return [
    quoteLiveEnabled.of(true),
    compositionProjectionEnd,
    EditorView.domEventHandlers({
      compositionstart(_event, view) {
        view.dispatch({ effects: setComposition.of(true) });
      },
      blur(_event, view) {
        if (quoteComposing(view.state))
          view.dispatch({ effects: quoteCompositionBlur.of(null) });
      },
      compositionend(_event, view) {
        const effect = setComposition.of(false);
        if (!deferCodeCompositionEnd(view, effect))
          deferCompositionProjectionEnd(view, effect);
      },
    }),
  ];
}
