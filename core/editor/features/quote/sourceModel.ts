import { createContainerSource } from "../../containerSource";
import type { Text } from "@codemirror/state";
import type { MarkdownNode, MarkdownTree } from "../../markdownContext";
import { calloutSourceIndex, calloutForQuote } from "../callout/sourceModel";
import type {
  QuoteBodyRow,
  QuoteModel,
  QuoteNode,
  QuoteOpaqueLeaf,
  QuoteSourceRange,
} from "./model";

interface Container {
  readonly node: MarkdownNode;
  readonly kind: "quote" | "list";
  readonly quote: number | null;
}

interface QuoteFact {
  readonly node: MarkdownNode;
  readonly prefixes: QuoteSourceRange[];
  readonly lines: Map<number, QuoteSourceRange>;
}

interface Leaf {
  readonly node: MarkdownNode;
  readonly path: readonly Container[];
  readonly kind: string;
  readonly owned?: QuoteSourceRange;
}

function span(node: QuoteSourceRange): QuoteSourceRange {
  return { from: node.from, to: node.to };
}

/** Source facts include list-contained quotes; runtime admission belongs to context. */
export function buildQuoteModel(
  source: Text,
  tree: MarkdownTree,
  excluded: readonly QuoteSourceRange[] = [],
): QuoteModel {
  const containers = createContainerSource(source, tree);
  const callouts = calloutSourceIndex(source, tree);
  const facts: QuoteFact[] = [];
  const quotes: QuoteNode[] = [];
  const leaves: Leaf[] = [];
  const listPaths: Array<Array<readonly Container[]>> = [];

  const visit = (
    node: MarkdownNode,
    path: readonly Container[],
    leaf: boolean,
  ): void => {
    let nested = path;
    let insideLeaf = leaf;
    if (node.name === "Blockquote") {
      const parent =
        path.findLast((part) => part.kind === "quote")?.quote ?? null;
      const list = path.findLast((part) => part.kind === "list");
      const index = quotes.length;
      nested = [...path, { node, kind: "quote", quote: index }];
      const prefixes: QuoteSourceRange[] = [];
      quotes.push({
        syntax: span(node),
        parent,
        depth: parent === null ? 1 : quotes[parent].depth + 1,
        listAncestor: list ? span(list.node) : null,
        prefixes,
      });
      facts.push({ node, prefixes, lines: new Map() });
      listPaths.push([]);
      if (!leaf) {
        const callout = calloutForQuote(callouts, node.from);
        if (callout?.header) {
          leaves.push({
            node,
            path: nested,
            kind: "CalloutHeader",
            owned: callout.headerLine,
          });
        } else if (callout) {
          leaves.push({ node, path: nested, kind: "Callout" });
          insideLeaf = true;
        }
      }
    } else if (node.name === "ListItem") {
      nested = [...path, { node, kind: "list", quote: null }];
      for (const part of path)
        if (part.kind === "quote") listPaths[part.quote!].push(nested);
      if (!leaf && path.some((part) => part.kind === "quote")) {
        let content = node.firstChild;
        while (content && /^(?:ListMark|QuoteMark)$/.test(content.name))
          content = content.nextSibling;
        if (!content) {
          leaves.push({ node, path: nested, kind: "ListBody" });
          insideLeaf = true;
        }
      }
    } else if (
      !leaf &&
      path.some((part) => part.kind === "quote") &&
      !/^(?:Document|BulletList|OrderedList|ListMark|QuoteMark)$/.test(
        node.name,
      )
    ) {
      const ordinary =
        node.name === "Paragraph" && path.at(-1)?.kind === "quote";
      leaves.push({
        node,
        path,
        kind: ordinary
          ? "Paragraph"
          : node.name === "Paragraph"
            ? "ListBody"
            : node.name,
      });
      insideLeaf = true;
    }
    if (
      node.name === "Paragraph" ||
      node.name === "TableCell" ||
      /^(?:ATX|Setext)Heading[1-6]$/.test(node.name)
    )
      return;
    for (let child = node.firstChild; child; child = child.nextSibling)
      visit(child, nested, insideLeaf);
  };
  visit(tree.topNode, [], false);

  for (const fact of facts) {
    for (const prefix of containers.quotePrefixes(fact.node)) {
      fact.prefixes.push(prefix);
      fact.lines.set(source.lineAt(prefix.from).from, prefix);
    }
  }

  const rows = new Map<number, QuoteBodyRow>();
  const opaque: QuoteOpaqueLeaf[] = [];
  const blocked = new Set<number>();
  const ownOpaque = (
    quote: number,
    kind: string,
    syntax: QuoteSourceRange,
    owned?: QuoteSourceRange,
  ): void => {
    const physical = owned ?? {
      from: Math.max(
        source.lineAt(syntax.from).from,
        source.lineAt(quotes[quote].syntax.from).from,
      ),
      to: Math.min(
        source.lineAt(syntax.to).to,
        source.lineAt(quotes[quote].syntax.to).to,
      ),
    };
    opaque.push({
      quote,
      kind,
      syntax: span(syntax),
      owned: physical,
    });
    const first = source.lineAt(physical.from).number;
    const last = source.lineAt(physical.to).number;
    for (let number = first; number <= last; number += 1)
      blocked.add(source.line(number).from);
  };
  const addRow = (
    quote: number,
    node: MarkdownNode,
    line: QuoteSourceRange,
  ): void => {
    const ancestors = containers.ancestors(node, line);
    if (node.name === "Blockquote")
      ancestors.push({
        kind: "quote",
        syntax: span(node),
        prefix: facts[quote].lines.get(line.from) ?? null,
      });
    const bodyFrom = ancestors.reduce(
      (from, part) => Math.max(from, part.prefix?.to ?? from),
      line.from,
    );
    rows.set(line.from, {
      quote,
      line: span(line),
      ancestors,
      bodyFrom,
      depth: quotes[quote].depth,
      parserOwner: { name: node.name, ...span(node) },
      kind: bodyFrom === line.to ? "empty" : "paragraph",
    });
  };

  for (const leaf of leaves) {
    const quote = leaf.path.findLast((part) => part.kind === "quote")!.quote!;
    if (leaf.kind !== "Paragraph")
      ownOpaque(quote, leaf.kind, leaf.owned ?? leaf.node, leaf.owned);
  }
  for (const leaf of leaves) {
    if (leaf.kind !== "Paragraph") continue;
    const quote = leaf.path.findLast((part) => part.kind === "quote")!.quote!;
    const first = source.lineAt(leaf.node.from).number;
    const last = source.lineAt(leaf.node.to).number;
    for (let number = first; number <= last; number += 1) {
      const line = source.line(number);
      if (!blocked.has(line.from)) addRow(quote, leaf.node, line);
    }
  }
  facts.forEach((fact, quote) => {
    for (const lineFrom of fact.lines.keys()) {
      if (blocked.has(lineFrom)) continue;
      const existing = rows.get(lineFrom);
      if (existing && existing.depth >= quotes[quote].depth) continue;
      const line = source.lineAt(lineFrom);
      const ancestors = [
        ...containers.ancestors(fact.node, line),
        {
          kind: "quote" as const,
          syntax: span(fact.node),
          prefix: fact.lines.get(line.from) ?? null,
        },
      ];
      const bodyFrom = ancestors.reduce(
        (from, part) => Math.max(from, part.prefix?.to ?? from),
        line.from,
      );
      if (!/^[ \t]*$/.test(source.sliceString(bodyFrom, line.to))) continue;
      const listPath = listPaths[quote].findLast((path) => {
        const item = path.at(-1)!.node;
        return item.from <= line.to && item.to >= line.from;
      });
      if (listPath)
        ownOpaque(quote, "ListBody", listPath.at(-1)!.node, span(line));
      else addRow(quote, fact.node, line);
    }
  });

  for (const range of excluded) {
    const first = source.lineAt(range.from).number;
    const last = source.lineAt(range.to).number;
    const owners = new Set<number>();
    for (let number = first; number <= last; number += 1) {
      const line = source.line(number);
      const owner = facts.findLastIndex(
        (fact) => fact.node.from <= line.to && fact.node.to >= line.from,
      );
      if (owner !== -1) owners.add(owner);
      rows.delete(line.from);
    }
    for (const quote of owners) ownOpaque(quote, "external", range);
  }
  return {
    source,
    quotes,
    rows: [...rows.values()].sort(
      (left, right) => left.line.from - right.line.from,
    ),
    opaque: opaque.sort((left, right) => left.owned.from - right.owned.from),
  };
}

export function quoteBodyAt(
  model: QuoteModel,
  position: number,
): QuoteBodyRow | null {
  return (
    model.rows.find(
      (row) => row.bodyFrom <= position && position <= row.line.to,
    ) ?? null
  );
}
