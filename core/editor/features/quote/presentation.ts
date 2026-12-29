import { searchableDecorations } from "../../searchReveal";
import {
  StateField,
  type EditorState,
  type Extension,
} from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { quoteContext } from "./context";
import { plainBlockChange } from "../../plainBlockChange";
import { quoteParagraphRuns } from "./paragraphs";
import { containerPresentation } from "../../containerPresentation";
import { calloutSourceIndex } from "../callout/sourceModel";
import { listContext } from "../structuredList/context";
import { canMapListDecorations } from "../structuredList/presentation";
import { createContainerSource } from "../../containerSource";
import {
  mathPresentation,
  mathPresentationHidesRange,
  mathPresentationOwnsLine,
} from "../math/presentation";
import { codePresentationOwnsLine } from "../codeBlock/presentation";
import { codeDraftAt } from "../codeBlock/draft";
import {
  tablePresentationOwnsLine,
  tablePresentationEnabled,
} from "../table/presentationState";
import { listFoldAnchors } from "../structuredList/folding";
import {
  externalOwnsLine,
  indexExternalSyntax,
} from "../structuredList/syntax";
import type { ListBodyRow } from "../structuredList/model";
import type { QuoteModel, QuoteSourceRange } from "./model";

export function quotePresentationLookup(
  model: QuoteModel,
  listRows: readonly ListBodyRow[],
) {
  const quotes = new Set(model.quotes.map((quote) => quote.syntax.from));
  const rows = new Set(listRows.map((row) => row.line.from));
  const callouts = model.opaque.filter(
    (leaf) => leaf.kind === "Callout" || leaf.kind === "CalloutHeader",
  );
  const calloutSyntax = indexExternalSyntax(
    callouts.map((leaf) => leaf.syntax),
  );
  const calloutLines = indexExternalSyntax(callouts.map((leaf) => leaf.owned));
  const listBodies = indexExternalSyntax(
    model.opaque
      .filter((leaf) => leaf.kind === "ListBody")
      .map((leaf) => leaf.owned),
  );
  return {
    hasQuote: (from: number) => quotes.has(from),
    hasListRow: (from: number) => rows.has(from),
    calloutOwnsLine: (from: number) =>
      externalOwnsLine(calloutLines, { from, to: from }),
    calloutContains(range: QuoteSourceRange): boolean {
      let low = 0;
      let high = calloutSyntax.entries.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (calloutSyntax.entries[middle].range.from <= range.from)
          low = middle + 1;
        else high = middle;
      }
      // Prefix maxima preserve a single containing owner, including nested ranges.
      return low > 0 && calloutSyntax.maxTo[low - 1] >= range.to;
    },
    listBodyOverlaps: (line: QuoteSourceRange) =>
      externalOwnsLine(listBodies, line),
  };
}

function decorations(state: EditorState): DecorationSet {
  const context = quoteContext(state);
  if (!context?.model.quotes.length) return Decoration.none;
  const { model } = context;
  const depths = new Map<number, number>();
  const listRows = listContext(state)?.rows ?? [];
  const lookup = quotePresentationLookup(model, listRows);
  const reservedLine = lookup.calloutOwnsLine;
  for (const quote of model.quotes) {
    if (lookup.calloutContains(quote.syntax)) continue;
    for (
      let number = state.doc.lineAt(quote.syntax.from).number;
      number <= state.doc.lineAt(quote.syntax.to).number;
      number += 1
    ) {
      const line = state.doc.line(number);
      if (reservedLine(line.from)) continue;
      depths.set(line.from, Math.max(depths.get(line.from) ?? 0, quote.depth));
    }
  }
  const rows = new Map(context.rows.map((row) => [row.line.from, row]));
  const containers = createContainerSource(state.doc, context.tree);
  const callouts = calloutSourceIndex(state.doc, context.tree);
  const lists = listContext(state)?.model ?? null;
  const paths = new Map(
    context.rows.map((row) => [row.line.from, row.ancestors]),
  );
  for (const row of listRows) {
    const item = lists!.items[row.item];
    paths.set(row.line.from, [
      ...lists!.containerLine(row.item, row.lineNumber).ancestors,
      { kind: "list", syntax: item.syntax, prefix: null },
    ]);
  }
  context.tree.iterate({
    enter(node) {
      if (node.name !== "Blockquote" || !lookup.hasQuote(node.from)) return;
      for (
        let number = state.doc.lineAt(node.from).number;
        number <= state.doc.lineAt(node.to).number;
        number++
      ) {
        const line = state.doc.line(number);
        const path = [
          ...containers.ancestors(node.node, line),
          {
            kind: "quote" as const,
            syntax: { from: node.from, to: node.to },
            prefix: null,
          },
        ];
        if (path.length > (paths.get(line.from)?.length ?? 0))
          paths.set(line.from, path);
      }
    },
  });
  const gaps = new Map(
    quoteParagraphRuns(model, context.createdBodies).flatMap((run) =>
      run.rows.map(
        (row) => [state.doc.lineAt(row.position).from, row.kind] as const,
      ),
    ),
  );
  const ranges = [...depths]
    .filter(([from]) => !tablePresentationOwnsLine(state, from))
    .map(([from, depth]) =>
      Decoration.line({
        class: [
          "paraflow-quote-rail",
          ...(rows.has(from) && !mathPresentationOwnsLine(state, from)
            ? ["paraflow-quote-row"]
            : []),
          ...(gaps.has(from) ? [`paraflow-paragraph-${gaps.get(from)}`] : []),
        ].join(" "),
        attributes: {
          "data-quote-depth": String(depth),
          style: `--paraflow-quote-depth: ${depth};${mathPresentationOwnsLine(state, from) ? "" : containerPresentation(lists, paths.get(from)!, callouts).style}`,
        },
      }).range(from),
    );
  const previous = new Map<number, number>();
  for (const prefix of model.quotes
    .flatMap((quote) => quote.prefixes)
    .sort((a, b) => a.from - b.from)) {
    const line = state.doc.lineAt(prefix.from);
    if (
      reservedLine(line.from) ||
      tablePresentationOwnsLine(state, line.from) ||
      codePresentationOwnsLine(state, line.from) ||
      mathPresentationOwnsLine(state, line.from)
    )
      continue;
    const listBody = lookup.listBodyOverlaps(line);
    if (!rows.has(line.from) && !listBody && !lookup.hasListRow(line.from))
      continue;
    const start = Math.max(
      previous.get(line.from) ?? line.from,
      ...(paths.get(line.from) ?? []).flatMap((part) =>
        part.prefix && part.prefix.to <= prefix.from ? [part.prefix.to] : [],
      ),
    );
    const before = state.sliceDoc(start, prefix.from);
    const from = /^[ \t]*$/.test(before) ? start : prefix.from;
    if (mathPresentationHidesRange(state, from, prefix.to)) continue;
    ranges.push(Decoration.replace({}).range(from, prefix.to));
    previous.set(line.from, prefix.to);
  }
  for (const row of context.rows) {
    if (
      reservedLine(row.line.from) ||
      tablePresentationOwnsLine(state, row.line.from) ||
      codePresentationOwnsLine(state, row.line.from) ||
      mathPresentationOwnsLine(state, row.line.from)
    )
      continue;
    for (const part of row.ancestors) {
      const prefix = part.prefix;
      if (
        part.kind === "list" &&
        prefix &&
        /^[ \t]*$/.test(state.sliceDoc(prefix.from, prefix.to)) &&
        !mathPresentationHidesRange(state, prefix.from, prefix.to)
      )
        ranges.push(Decoration.replace({}).range(prefix.from, prefix.to));
    }
  }
  return Decoration.set(ranges, true);
}

const presentation = StateField.define<DecorationSet>({
  create: decorations,
  update(value, transaction) {
    if (plainBlockChange(transaction) && canMapListDecorations(transaction) &&
        quoteContext(transaction.startState)?.createdBodies.length === 0 &&
        quoteContext(transaction.state)?.createdBodies.length === 0)
      return value.map(transaction.changes);
    return (transaction.state.facet(tablePresentationEnabled) &&
      listFoldAnchors(transaction.startState) !==
        listFoldAnchors(transaction.state)) ||
      quoteContext(transaction.startState) !==
        quoteContext(transaction.state) ||
      codeDraftAt(transaction.startState) !== codeDraftAt(transaction.state) ||
      transaction.startState.field(mathPresentation, false) !==
        transaction.state.field(mathPresentation, false)
      ? decorations(transaction.state)
      : value;
  },
  provide: (field) => searchableDecorations(field, (value) => value),
});

export function createQuotePresentationExtension(): Extension {
  return [
    presentation,
    EditorView.baseTheme({
      ".cm-line.paraflow-quote-rail": { position: "relative" },
      ".cm-line.paraflow-quote-rail::before": {
        content: '""',
        position: "absolute",
        pointerEvents: "none",
        left: "0",
        top: "0",
        bottom: "0",
        right: "0",
        opacity: "var(--paraflow-quote-opacity, .25)",
        backgroundImage: "var(--paraflow-quote-rail-images)",
        backgroundPosition: "var(--paraflow-quote-rail-offsets)",
        backgroundSize: "var(--paraflow-quote-width, 4px) 100%",
        backgroundRepeat: "no-repeat",
      },
      ".cm-line:is(.paraflow-quote-row, .paraflow-quoted-heading)": {
        paddingLeft: "var(--paraflow-container-padding)",
        color: "var(--paraflow-quote-color, inherit)",
      },
      ".paraflow-quote-row .paraflow-list-marker": {
        position: "absolute",
        left: "var(--paraflow-list-marker-offset)",
        marginLeft: "0",
      },
      '.cm-content[data-paraflow-editor-mode="live"]': {
        "--paraflow-paragraph-gap": ".5em",
        "--paraflow-body-line-height": "1.6",
      },
      ".cm-line.paraflow-quote-row.paraflow-paragraph-gap-head": {
        height: "var(--paraflow-paragraph-gap)",
        minHeight: "0",
        lineHeight: "0",
        paddingTop: "0",
        paddingBottom: "0",
        overflow: "hidden",
      },
      ".cm-line.paraflow-quote-row.paraflow-paragraph-folded": {
        height: "0",
        minHeight: "0",
        lineHeight: "0",
        paddingTop: "0",
        paddingBottom: "0",
        overflow: "hidden",
      },
      ".cm-line.paraflow-quote-row.paraflow-paragraph-editable": {
        lineHeight: "var(--paraflow-body-line-height)",
      },
    }),
  ];
}
