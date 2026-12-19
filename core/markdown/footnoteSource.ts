import type { Text } from "@codemirror/state";
import type { MarkdownNode, MarkdownTree } from "../editor/markdownContext";
import { createContainerSource } from "../editor/containerSource";
import { editorFrontmatter } from "./frontmatter";

export interface FootnoteRange {
  readonly from: number;
  readonly to: number;
}

export interface FootnoteBodyRow {
  readonly lineNumber: number;
  readonly line: FootnoteRange;
  readonly body: FootnoteRange;
  readonly paragraph: FootnoteRange | null;
  readonly partialTab: {
    readonly from: number;
    readonly residualColumns: number;
  } | null;
  readonly editable: boolean;
}

export interface FootnoteReference {
  readonly syntax: FootnoteRange;
  readonly id: FootnoteRange;
  readonly rawId: string;
  readonly key: string;
  readonly occurrence: number;
  readonly form: "shortcut" | "image-label";
  readonly definitionIndices: readonly number[];
  readonly status: "resolved" | "missing" | "duplicate";
}

export interface FootnoteDefinition {
  readonly syntax: FootnoteRange;
  readonly marker: FootnoteRange;
  readonly id: FootnoteRange;
  readonly rawId: string;
  readonly key: string;
  readonly rows: readonly FootnoteBodyRow[];
  readonly referenceIndices: readonly number[];
  readonly status: "resolved" | "orphan" | "duplicate";
}

export interface FootnoteSourceIndex {
  readonly source: Text;
  readonly tree: MarkdownTree;
  readonly definitions: readonly FootnoteDefinition[];
  readonly references: readonly FootnoteReference[];
}

const literalNodes =
  /^(?:InlineCode|FencedCode|CodeBlock|HTMLBlock|HTMLTag|URL|LinkTitle|Autolink|MathInline|MathBlock)$/;
const voidHtmlTags =
  /^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/;

function span(node: FootnoteRange): FootnoteRange {
  return { from: node.from, to: node.to };
}

export function footnoteIdentifierKey(rawId: string): string {
  return rawId
    .replace(/[\t\n\r ]+/g, " ")
    .replace(/^ | $/g, "")
    .toLowerCase()
    .toUpperCase();
}

function ordinaryContainer(source: Text, owner: MarkdownNode): boolean {
  for (let node = owner.parent; node; node = node.parent) {
    if (node.name === "Task") continue;
    if (node.name === "Blockquote") {
      const firstLine = source.lineAt(node.from);
      let content = node.firstChild;
      while (content?.name === "QuoteMark" && content.from <= firstLine.to)
        content = content.nextSibling;
      if (
        content?.name === "Paragraph" &&
        content.from <= firstLine.to &&
        /^\[![^\]\r\n]+\]/.test(source.sliceString(content.from, firstLine.to))
      )
        return false;
    } else if (
      !/^(?:Document|BulletList|OrderedList|ListItem)$/.test(node.name)
    )
      return false;
  }
  return true;
}

/** Pair existing HTMLTag facts using the editor's inline-element convention. */
function inlineHtmlRanges(source: Text, tree: MarkdownTree): FootnoteRange[] {
  const ranges: FootnoteRange[] = [];
  const visit = (node: MarkdownNode): void => {
    if (
      node.name === "Paragraph" ||
      node.name === "TableCell" ||
      /^(?:ATX|Setext)Heading[1-6]$/.test(node.name)
    ) {
      const stack: Array<{ name: string; from: number }> = [];
      const tags = (child: MarkdownNode): void => {
        if (child.name === "HTMLTag") {
          const raw = source.sliceString(child.from, child.to);
          const tag = /^<\s*(\/?)\s*([A-Za-z][\w:-]*)\b/.exec(raw);
          if (!tag) return;
          const name = tag[2].toLowerCase();
          if (tag[1]) {
            const opening = stack.findLastIndex((part) => part.name === name);
            if (opening !== -1) {
              ranges.push({ from: stack[opening].from, to: child.to });
              stack.splice(opening);
            }
          } else if (!voidHtmlTags.test(name) && !/\/\s*>$/.test(raw))
            stack.push({ name, from: child.from });
          return;
        }
        if (literalNodes.test(child.name)) return;
        for (let next = child.firstChild; next; next = next.nextSibling)
          tags(next);
      };
      tags(node);
      for (const opening of stack)
        ranges.push({ from: opening.from, to: node.to });
      return;
    }
    if (literalNodes.test(node.name)) return;
    for (let child = node.firstChild; child; child = child.nextSibling)
      visit(child);
  };
  visit(tree.topNode);
  return ranges;
}

export function buildFootnoteSourceIndex(
  source: Text,
  tree: MarkdownTree,
): FootnoteSourceIndex {
  const containers = createContainerSource(source, tree);
  const metadata = editorFrontmatter({
    length: source.length,
    read: (from, to) => source.sliceString(from, to),
  });
  const html = inlineHtmlRanges(source, tree);
  const definitions: Omit<FootnoteDefinition, "referenceIndices" | "status">[] =
    [];
  const references: Omit<
    FootnoteReference,
    "occurrence" | "definitionIndices" | "status"
  >[] = [];
  const visit = (node: MarkdownNode): void => {
    if (
      (metadata && node.to <= metadata.to) ||
      literalNodes.test(node.name) ||
      html.some((range) => range.from <= node.from && node.to <= range.to)
    )
      return;
    if (node.name === "FootnoteDefinition") {
      const first = source.lineAt(node.from);
      const header = /^\[\^[^\]\r\n]+\]:[ \t]*/.exec(
        source.sliceString(node.from, first.to),
      );
      if (!header) throw new Error("FootnoteDefinition header contract failed");
      const marker = { from: node.from, to: node.from + header[0].length };
      const id = {
        from: node.from + 2,
        to: node.from + header[0].indexOf("]"),
      };
      const rawId = source.sliceString(id.from, id.to);
      const paragraphs = node.getChildren("Paragraph");
      const ordinary = ordinaryContainer(source, node);
      const rows: FootnoteBodyRow[] = [];
      const last = source.lineAt(node.to);
      for (let number = first.number; number <= last.number; number++) {
        const line = source.line(number);
        const body =
          number === first.number
            ? { from: marker.to, partialTab: null }
            : containers.bodyLine(node, number, 4);
        const to = Math.min(line.to, node.to);
        const paragraph = paragraphs.find(
          (part) => part.from <= body.from && to <= part.to,
        );
        rows.push({
          lineNumber: number,
          line: span(line),
          body: { from: body.from, to },
          paragraph: paragraph ? span(paragraph) : null,
          partialTab: body.partialTab,
          editable: ordinary && !!paragraph && !body.partialTab,
        });
      }
      definitions.push({
        syntax: span(node),
        marker,
        id,
        rawId,
        key: footnoteIdentifierKey(rawId),
        rows,
      });
    }
    if (node.name === "Link" || node.name === "Image") {
      const marks = node.getChildren("LinkMark");
      if (
        (!metadata || metadata.to <= node.from) &&
        marks.length === 2 &&
        marks[0].from === node.from &&
        marks[1].to === node.to &&
        !node.getChild("URL") &&
        !node.getChild("LinkLabel")
      ) {
        const syntax = {
          from: marks[0].to - 1,
          to: marks[1].to,
        };
        const id = { from: marks[0].to + 1, to: marks[1].from };
        const rawId = source.sliceString(id.from, id.to);
        if (
          source.sliceString(marks[0].to, id.from) === "^" &&
          rawId.length &&
          !/[[\]\r\n]/.test(rawId)
        )
          references.push({
            syntax,
            id,
            rawId,
            key: footnoteIdentifierKey(rawId),
            form: node.name === "Image" ? "image-label" : "shortcut",
          });
      }
      return;
    }
    for (let child = node.firstChild; child; child = child.nextSibling)
      visit(child);
  };
  visit(tree.topNode);
  definitions.sort((left, right) => left.syntax.from - right.syntax.from);
  references.sort((left, right) => left.syntax.from - right.syntax.from);
  const definitionGroups = new Map<string, number[]>();
  definitions.forEach((definition, index) => {
    const group = definitionGroups.get(definition.key) ?? [];
    group.push(index);
    definitionGroups.set(definition.key, group);
  });
  const referenceGroups = new Map<string, number[]>();
  const linkedReferences: FootnoteReference[] = references.map(
    (reference, index) => {
      const group = referenceGroups.get(reference.key) ?? [];
      group.push(index);
      referenceGroups.set(reference.key, group);
      const definitionIndices = definitionGroups.get(reference.key) ?? [];
      return {
        ...reference,
        occurrence: group.length,
        definitionIndices,
        status:
          definitionIndices.length > 1
            ? "duplicate"
            : definitionIndices.length
              ? "resolved"
              : "missing",
      };
    },
  );
  return {
    source,
    tree,
    references: linkedReferences,
    definitions: definitions.map((definition) => {
      const referenceIndices = referenceGroups.get(definition.key) ?? [];
      return {
        ...definition,
        referenceIndices,
        status:
          definitionGroups.get(definition.key)!.length > 1
            ? "duplicate"
            : referenceIndices.length
              ? "resolved"
              : "orphan",
      };
    }),
  };
}

export function footnoteDefinitionText(
  index: FootnoteSourceIndex,
  definition: number,
): string {
  return index.definitions[definition].rows
    .map(
      (row) =>
        " ".repeat(row.partialTab?.residualColumns ?? 0) +
        index.source.sliceString(row.body.from, row.body.to),
    )
    .join("\n");
}

export function footnoteDefinitionTarget(
  index: FootnoteSourceIndex,
  reference: number,
): FootnoteRange | null {
  const targets = index.references[reference].definitionIndices;
  if (targets.length !== 1) return null;
  const definition = index.definitions[targets[0]];
  const from = definition.rows[0].body.from;
  return { from, to: from };
}

export function footnoteReferenceTarget(
  index: FootnoteSourceIndex,
  definition: number,
  occurrence: number,
): FootnoteRange | null {
  for (const reference of index.definitions[definition].referenceIndices)
    if (index.references[reference].occurrence === occurrence)
      return index.references[reference].syntax;
  return null;
}
