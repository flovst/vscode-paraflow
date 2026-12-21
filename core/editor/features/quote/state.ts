import { invertedEffects } from "@codemirror/commands";
import { ensureSyntaxTree } from "@codemirror/language";
import {
  MapMode,
  StateEffect,
  StateField,
  type ChangeDesc,
  type EditorState,
  type Extension,
} from "@codemirror/state";
import { createContainerSource } from "../../containerSource";
import { quoteContextState } from "./context";
import { createQuoteDraftStateExtension } from "./draft";
import type { CreatedQuoteBody } from "./editPlan";
import type { QuoteSourceRange } from "./model";
import { createQuoteNavigationCommonExtension } from "./navigation";

function mapBodies(
  bodies: readonly CreatedQuoteBody[],
  changes: ChangeDesc,
): CreatedQuoteBody[] {
  return bodies.flatMap((body) => {
    const lineFrom = changes.mapPos(body.lineFrom, 1, MapMode.TrackDel);
    const bodyFrom = changes.mapPos(body.bodyFrom, -1, MapMode.TrackDel);
    const ownerFrom = changes.mapPos(body.ownerFrom, 1, MapMode.TrackAfter);
    return lineFrom === null || bodyFrom === null || ownerFrom === null
      ? []
      : [{ ...body, lineFrom, bodyFrom, ownerFrom }];
  });
}

export const registerCreatedQuoteBodies = StateEffect.define<
  readonly CreatedQuoteBody[]
>({ map: mapBodies });
export const consumeCreatedQuoteBody = StateEffect.define<number>();
export const clearQuoteBodies = StateEffect.define<null>();
export const restoreCreatedQuoteBodies = StateEffect.define<
  readonly CreatedQuoteBody[]
>({ map: mapBodies });

export function quoteOwnerExists(
  state: EditorState,
  ownerFrom: number,
): boolean {
  const tree = ensureSyntaxTree(state, state.doc.lineAt(ownerFrom).to, 50);
  if (!tree) return true;
  for (
    let node = tree.resolveInner(ownerFrom, 1);
    node.parent;
    node = node.parent
  )
    if (node.name === "Blockquote" && node.from === ownerFrom) return true;
  return false;
}

export function quoteSourceMarkerSurvives(
  changes: ChangeDesc,
  marker: QuoteSourceRange,
): boolean {
  let survives = true;
  changes.iterChangedRanges((from, to) => {
    if (from < marker.to && marker.from < to) survives = false;
  });
  return survives;
}

/** Source markers on the actual path own state identity even when reparsing keeps the inner owner. */
export function quoteSourcePathSurvives(
  state: EditorState,
  position: number,
  changes: ChangeDesc,
): boolean {
  const line = state.doc.lineAt(position);
  const tree = ensureSyntaxTree(state, line.to, 50);
  if (!tree) return true;
  const containers = createContainerSource(state.doc, tree, line.to);
  const node = tree.resolveInner(position, -1);
  const ancestors = containers.ancestors(node, line);
  for (const ancestor of ancestors) {
    let marker: QuoteSourceRange;
    if (ancestor.kind === "quote")
      marker = { from: ancestor.syntax.from, to: ancestor.syntax.from + 1 };
    else {
      let item = tree.resolveInner(ancestor.syntax.from, 1);
      while (item.name !== "ListItem" || item.from !== ancestor.syntax.from)
        item = item.parent!;
      const token = item.getChild("ListMark")!;
      marker = { from: token.from, to: token.to };
    }
    if (
      !quoteSourceMarkerSurvives(changes, marker) ||
      (ancestor.kind === "quote" &&
        ancestor.prefix &&
        !quoteSourceMarkerSurvives(changes, {
          from: ancestor.prefix.from,
          to: ancestor.prefix.from + 1,
        }))
    )
      return false;
  }
  return true;
}

function createdBodyOwner(
  state: EditorState,
  record: CreatedQuoteBody,
): boolean {
  const line = state.doc.lineAt(record.bodyFrom);
  const tree = ensureSyntaxTree(state, line.to, 50);
  if (!tree) return true;
  const containers = createContainerSource(state.doc, tree, line.to);
  for (
    let node = tree.resolveInner(record.bodyFrom, -1);
    node.parent;
    node = node.parent
  ) {
    if (node.name !== "QuoteMark" && node.name !== "Blockquote") return false;
    if (node.name !== "Blockquote") continue;
    if (node.from !== record.ownerFrom) return false;
    const prefixes = [
      ...containers.ancestors(node, line),
      {
        kind: "quote" as const,
        syntax: { from: node.from, to: node.to },
        prefix:
          containers
            .quotePrefixes(node)
            .find((part) => line.from <= part.from && part.to <= line.to) ??
          null,
      },
    ];
    return (
      prefixes.every((part) => part.kind !== "quote" || part.prefix !== null) &&
      prefixes.reduce(
        (from, part) => Math.max(from, part.prefix?.to ?? from),
        line.from,
      ) === record.bodyFrom
    );
  }
  return false;
}

const createdQuoteBodies = StateField.define<readonly CreatedQuoteBody[]>({
  create: () => [],
  update(bodies, transaction) {
    if (transaction.effects.some((effect) => effect.is(clearQuoteBodies)))
      return [];
    const restored = transaction.effects
      .filter((effect) => effect.is(restoreCreatedQuoteBodies))
      .at(-1);
    if (restored) return restored.value;
    const consumed = new Set(
      transaction.effects
        .filter((effect) => effect.is(consumeCreatedQuoteBody))
        .map((effect) => effect.value),
    );
    const upserts = transaction.effects
      .filter((effect) => effect.is(registerCreatedQuoteBodies))
      .flatMap((effect) => effect.value);
    if (!transaction.docChanged && !consumed.size && !upserts.length)
      return bodies;
    const next = new Map(
      mapBodies(
        bodies.filter(
          (body, index) =>
            !consumed.has(index) &&
            (!transaction.docChanged ||
              quoteSourcePathSurvives(
                transaction.startState,
                body.bodyFrom,
                transaction.changes,
              )),
        ),
        transaction.changes,
      ).map((body) => [body.lineFrom, body]),
    );
    for (const record of upserts) next.set(record.lineFrom, record);
    return [...next.values()].filter((record) => {
      const line = transaction.newDoc.lineAt(record.bodyFrom);
      return (
        line.from === record.lineFrom &&
        record.bodyFrom === line.to &&
        createdBodyOwner(transaction.state, record)
      );
    });
  },
});

export function quoteCreatedBodies(
  state: EditorState,
): readonly CreatedQuoteBody[] {
  return state.field(createdQuoteBodies);
}

const createdBodyHistory = invertedEffects.of((transaction) => {
  if (!transaction.docChanged) return [];
  const before = quoteCreatedBodies(transaction.startState);
  const after = quoteCreatedBodies(transaction.state);
  return before.length || after.length
    ? [restoreCreatedQuoteBodies.of(before)]
    : [];
});

let common: Extension | undefined;

export function createQuoteCommonExtension(): Extension {
  return (common ??= [
    createdQuoteBodies,
    createQuoteDraftStateExtension(),
    quoteContextState,
    createQuoteNavigationCommonExtension(),
    createdBodyHistory,
  ]);
}
