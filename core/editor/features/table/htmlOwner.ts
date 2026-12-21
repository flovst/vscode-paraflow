import { htmlLanguage } from "@codemirror/lang-html";
import type { Text } from "@codemirror/state";
import { IterMode, type Tree } from "@lezer/common";
import { editorFrontmatter } from "../../../markdown/frontmatter";
import { documentText } from "../../../markdown/documentText";
import { createContainerSource } from "../../containerSource";
import { readHtmlTableSource, type HtmlTableSource } from "./htmlSource";
import type { TableRange } from "./sourceModel";

const protectedNodes =
  /^(?:FencedCode|CodeBlock|MathBlock|MathInline|FootnoteDefinition|Blockquote|BulletList|OrderedList|Table)$/;
const literalNodes = /^(?:Escape|InlineCode|URL|LinkTitle|Autolink)$/;
const lineSpace = /[ \t\r\f]/;

// Markdown traversal supplies ordered ranges; merging does not need a sort.
function appendRange(ranges: TableRange[], from: number, to: number): void {
  const previous = ranges.at(-1);
  if (previous && from <= previous.to)
    ranges[ranges.length - 1] = {
      from: previous.from,
      to: Math.max(previous.to, to),
    };
  else ranges.push({ from, to });
}

export function findHtmlTableOwners(
  source: Text,
  tree: Tree,
): readonly HtmlTableSource[] {
  const raw = documentText(source);
  if (!/<table/i.test(raw)) return [];
  const mask: TableRange[] = [],
    protectedRanges: TableRange[] = [],
    openers: TableRange[] = [],
    containers: HtmlTableSource[] = [];
  const containerSource = () => createContainerSource(source, tree);
  const metadata = editorFrontmatter({
    length: raw.length,
    // Keep CRLF coordinates while applying the shared LF delimiter rules.
    read: (from, to) => raw.slice(from, to).replace(/\r/g, " "),
  });
  if (metadata) {
    appendRange(mask, metadata.from, metadata.to);
    appendRange(protectedRanges, metadata.from, metadata.to);
  }
  tree.iterate({
    mode: IterMode.IgnoreMounts,
    enter(node) {
      if (node.name === "HTMLBlock" && node.node.parent?.name === "Document")
        openers.push({ from: node.from, to: node.to });
      else if (
        node.name === "HTMLBlock" &&
        (!metadata || node.from >= metadata.to) &&
        (node.node.parent?.name === "Blockquote" ||
          node.node.parent?.name === "ListItem") &&
        /^<table[\t \r\n>]/i.test(
          raw.slice(node.from, Math.min(node.from + 8, node.to)),
        )
      ) {
        const line = source.lineAt(node.from);
        const prefix = containerSource().continuationPrefix(
          node.node,
          line.number,
        );
        const read = readHtmlTableSource(source, node, prefix);
        if (read.kind === "table") containers.push(read.table);
      }
      if (protectedNodes.test(node.name)) {
        appendRange(mask, node.from, node.to);
        appendRange(protectedRanges, node.from, node.to);
        if (!/^(?:Blockquote|BulletList|OrderedList)$/.test(node.name))
          return false;
      }
      if (node.name === "HTMLBlock") return false;
      if (literalNodes.test(node.name)) {
        appendRange(mask, node.from, node.to);
        return false;
      }
    },
  });
  if (!openers.length) return containers;

  // split("") preserves UTF-16 offsets, including individual surrogate units.
  const discovery = raw.split("");
  for (const range of mask)
    for (let at = range.from; at < range.to; at++)
      if (discovery[at] !== "\r" && discovery[at] !== "\n") discovery[at] = " ";
  const html = htmlLanguage.parser.parse(discovery.join(""));
  const found: HtmlTableSource[] = [];
  let openerIndex = 0,
    protectedIndex = 0;
  let lineEnd = -1,
    contentStart = 0,
    contentEnd = 0;
  // Candidates are disjoint and ordered, so physical lines are scanned once.
  const moveLine = (position: number): void => {
    while (lineEnd < position) {
      contentStart = lineEnd + 1;
      lineEnd = raw.indexOf("\n", contentStart);
      if (lineEnd < 0) lineEnd = raw.length;
      contentEnd = lineEnd;
      while (contentStart < contentEnd && lineSpace.test(raw[contentStart]))
        contentStart++;
      while (contentEnd > contentStart && lineSpace.test(raw[contentEnd - 1]))
        contentEnd--;
    }
  };
  const cursor = html.cursor(IterMode.IgnoreMounts);
  if (!cursor.firstChild()) return containers;
  do {
    const node = cursor.node;
    if (node.name !== "Element") continue;
    const open = node.getChild("OpenTag"),
      close = node.getChild("CloseTag"),
      name = open?.getChild("TagName");
    if (!open || !close || !name) continue;
    if (raw.slice(name.from, name.to).toLowerCase() !== "table") continue;
    while (openerIndex < openers.length && openers[openerIndex].to <= open.from)
      openerIndex++;
    const owner = openers[openerIndex];
    if (!owner || open.from < owner.from || open.to > owner.to) continue;
    while (
      protectedIndex < protectedRanges.length &&
      protectedRanges[protectedIndex].to <= node.from
    )
      protectedIndex++;
    if (
      protectedIndex < protectedRanges.length &&
      protectedRanges[protectedIndex].from < node.to
    )
      continue;
    moveLine(node.from);
    if (contentStart !== node.from) continue;
    moveLine(node.to);
    if (contentEnd !== node.to) continue;
    const read = readHtmlTableSource(source, { from: node.from, to: node.to });
    if (read.kind === "table") found.push(read.table);
  } while (cursor.nextSibling());
  return containers.length
    ? [...found, ...containers].sort(
        (first, second) => first.syntax.from - second.syntax.from,
      )
    : found;
}
