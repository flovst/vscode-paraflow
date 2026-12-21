import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { StateField, type EditorState } from "@codemirror/state";
import { createContainerSource } from "../../containerSource";
import { externalSyntaxRanges, type MarkdownTree } from "../../markdownContext";
import { plainBlockChange } from "../../plainBlockChange";
import type { CreatedQuoteBody } from "./editPlan";
import type { QuoteBodyRow, QuoteModel, QuoteSourceRange } from "./model";
import { buildQuoteModel } from "./sourceModel";
import { quoteEditableRowAt } from "./paragraphs";
import { quoteCreatedBodies } from "./state";
import { quoteDraftAt, quoteLiveEnabled, type QuoteDraft } from "./draft";

export interface QuoteContext {
  readonly tree: MarkdownTree;
  readonly model: QuoteModel;
  readonly excluded: readonly QuoteSourceRange[];
  readonly rows: readonly QuoteBodyRow[];
  readonly createdBodies: readonly CreatedQuoteBody[];
}

function admittedModel(
  model: QuoteModel,
  draft: QuoteDraft | null,
  tree: MarkdownTree,
): QuoteModel {
  if (!draft) return model;
  const pending = model.quotes.findIndex((quote) => quote.syntax.from === draft.markerFrom);
  const kept = new Map<number, number>();
  const delayed = new Set<number>();
  model.quotes.forEach((quote, index) => {
    if (
      index === pending ||
      (quote.parent !== null && delayed.has(quote.parent))
    )
      delayed.add(index);
    else kept.set(index, kept.size);
  });
  const quotes = model.quotes
    .filter((_quote, index) => kept.has(index))
    .map((quote) => ({
      ...quote,
      parent: quote.parent === null ? null : kept.get(quote.parent)!,
    }));
  const rows = model.rows.flatMap((row): QuoteBodyRow[] => {
    if (!delayed.has(row.quote))
      return [{ ...row, quote: kept.get(row.quote)! }];
    const owner =
      draft.owner?.kind !== "quote"
        ? -1
        : model.quotes.findIndex(
            (quote) => quote.syntax.from === draft.owner!.from,
          );
    if (owner < 0) return [];
    const ancestors = row.ancestors.filter(
      (part) =>
        part.kind !== "quote" ||
        !model.quotes.some(
          (quote, index) =>
            delayed.has(index) && quote.syntax.from === part.syntax.from,
        ),
    );
    const bodyFrom = ancestors.reduce(
      (from, part) => Math.max(from, part.prefix?.to ?? from),
      row.line.from,
    );
    return [
      {
        ...row,
        quote: kept.get(owner)!,
        ancestors,
        depth: model.quotes[owner].depth,
        bodyFrom,
        kind: bodyFrom === row.line.to ? "empty" : "paragraph",
        parserOwner: { name: "Paragraph", from: bodyFrom, to: row.line.to },
      },
    ];
  });
  const opaque = model.opaque
    .filter((leaf) => !delayed.has(leaf.quote))
    .map((leaf) => ({ ...leaf, quote: kept.get(leaf.quote)! }));
  if (draft.owner?.kind === "quote") {
    const owner = model.quotes.findIndex(
      (quote) => quote.syntax.from === draft.owner!.from,
    );
    const line = model.source.lineAt(draft.markerFrom);
    if (owner >= 0 && !rows.some((row) => row.line.from === line.from)) {
      const containers = createContainerSource(model.source, tree);
      let node = tree.resolveInner(model.quotes[owner].syntax.from, 1);
      while (
        node.name !== "Blockquote" ||
        node.from !== model.quotes[owner].syntax.from
      )
        node = node.parent!;
      const ancestors = [
        ...containers.ancestors(node, line),
        {
          kind: "quote" as const,
          syntax: model.quotes[owner].syntax,
          prefix:
            model.quotes[owner].prefixes.find(
              (part) => line.from <= part.from && part.to <= line.to,
            ) ?? null,
        },
      ];
      const bodyFrom = ancestors.reduce(
        (from, part) => Math.max(from, part.prefix?.to ?? from),
        line.from,
      );
      rows.push({
        quote: kept.get(owner)!,
        line: { from: line.from, to: line.to },
        ancestors,
        bodyFrom,
        depth: model.quotes[owner].depth,
        kind: "paragraph",
        parserOwner: { name: "Paragraph", from: bodyFrom, to: line.to },
      });
      rows.sort((left, right) => left.line.from - right.line.from);
    }
  }
  return { ...model, quotes, rows, opaque };
}

function buildContext(state: EditorState): QuoteContext | null {
  if (!state.facet(quoteLiveEnabled)) return null;
  const tree = ensureSyntaxTree(state, state.doc.length, 50);
  if (!tree) return null;
  const excluded = externalSyntaxRanges(state, tree);
  const model = admittedModel(
    buildQuoteModel(state.doc, tree, excluded),
    quoteDraftAt(state),
    tree,
  );
  const createdBodies = quoteCreatedBodies(state).filter((record) => {
    const row = quoteEditableRowAt(model, record.bodyFrom, [record]);
    return (
      row?.line.from === record.lineFrom &&
      row.bodyFrom === record.bodyFrom &&
      model.quotes[row.quote].syntax.from === record.ownerFrom
    );
  });
  if (!createdBodies.length)
    return { tree, model, excluded, rows: model.rows, createdBodies };
  const rows = new Map(model.rows.map((row) => [row.line.from, row]));
  for (const record of createdBodies) {
    const row = quoteEditableRowAt(model, record.bodyFrom, createdBodies)!;
    rows.set(row.line.from, row);
  }
  return {
    tree,
    model,
    excluded,
    rows: [...rows.values()].sort((a, b) => a.line.from - b.line.from),
    createdBodies,
  };
}

// Only used for changes in a separate top-level block. All parts of a
// quote, including a surrounding list and parser owners, move together.
function moveQuotes(model: QuoteModel, source: EditorState["doc"], from: number, delta: number): QuoteModel {
  if (!delta || (model.quotes.at(-1)?.syntax.from ?? -1) < from)
    return { ...model, source };
  const move = (range: QuoteSourceRange) => ({ from: range.from + delta, to: range.to + delta });
  return {
    source,
    quotes: model.quotes.map(quote => quote.syntax.from < from ? quote : {
      ...quote,
      syntax: move(quote.syntax),
      listAncestor: quote.listAncestor && move(quote.listAncestor),
      prefixes: quote.prefixes.map(move),
    }),
    rows: model.rows.map(row => row.line.from < from ? row : {
      ...row,
      line: move(row.line),
      bodyFrom: row.bodyFrom + delta,
      parserOwner: { name: row.parserOwner.name, ...move(row.parserOwner) },
      ancestors: row.ancestors.map(part => ({
        ...part, syntax: move(part.syntax), prefix: part.prefix && move(part.prefix),
      })),
    }),
    opaque: model.opaque.map(leaf => leaf.owned.from < from ? leaf : {
      ...leaf, syntax: move(leaf.syntax), owned: move(leaf.owned),
    }),
  };
}

export const quoteContextState = StateField.define<QuoteContext | null>({
  create: buildContext,
  update(value, transaction) {
    const edit = value && plainBlockChange(transaction);
    if (edit && !value.createdBodies.length && !quoteCreatedBodies(transaction.state).length &&
        !quoteDraftAt(transaction.startState) && !quoteDraftAt(transaction.state)) {
      const tree = syntaxTree(transaction.state);
      const model = moveQuotes(value.model, transaction.newDoc, edit.from, edit.delta);
      return { tree, model, rows: model.rows, excluded: externalSyntaxRanges(transaction.state, tree), createdBodies: [] };
    }
    return !value ||
      transaction.docChanged ||
      transaction.reconfigured ||
      syntaxTree(transaction.startState) !== syntaxTree(transaction.state) ||
      quoteCreatedBodies(transaction.startState) !==
        quoteCreatedBodies(transaction.state) ||
      quoteDraftAt(transaction.startState) !== quoteDraftAt(transaction.state)
      ? buildContext(transaction.state)
      : value;
  },
});

export function quoteContext(state: EditorState): QuoteContext | null {
  return state.field(quoteContextState, false) ?? null;
}
export function quoteBodyRowAt(
  context: QuoteContext,
  position: number,
): QuoteBodyRow | null {
  return quoteEditableRowAt(context.model, position, context.createdBodies);
}
