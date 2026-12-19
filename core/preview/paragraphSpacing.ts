import type { Paragraph, Root, RootContent, PhrasingContent } from "mdast";
import type { Plugin } from "unified";

import {
  partitionParagraphRun,
  type ParagraphRunKind,
} from "../markdown/paragraphRuns";

export const READING_SPACING_BEFORE = "paraflow-reading-spacing-before";
export const READING_SPACING_AFTER = "paraflow-reading-spacing-after";
export const READING_GAP = "paraflow-reading-gap";
export const READING_EMPTY = "paraflow-reading-empty";
export const READING_WHITESPACE = "paraflow-reading-whitespace";
export const READING_PARAGRAPH = "paraflow-reading-paragraph";
export const READING_BODY_GAP = "paraflow-reading-body-gap";

const voidTags = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);
const rawTextTags = new Set(["script", "style", "textarea", "title"]);

function updateHtmlScope(value: string, open: string[]): void {
  const tags =
    /<!--[\s\S]*?-->|<\/?([A-Za-z][\w:-]*)\b(?:"[^"]*"|'[^']*'|[^'">])*>/g;
  for (const match of value.matchAll(tags)) {
    if (!match[1]) continue;
    const name = match[1].toLowerCase();
    const closing = /^<\//.test(match[0]);
    const raw = open.at(-1);
    if (raw && rawTextTags.has(raw) && !(closing && name === raw)) continue;
    if (closing) {
      const index = open.lastIndexOf(name);
      if (index !== -1) open.splice(index);
    } else if (!voidTags.has(name) && !/\/\s*>$/.test(match[0]))
      open.push(name);
  }
}

function visitHtml(node: RootContent | PhrasingContent, open: string[]): void {
  if (node.type === "html") updateHtmlScope(node.value, open);
  else if (
    [
      "paragraph",
      "heading",
      "strong",
      "emphasis",
      "delete",
      "link",
      "linkReference",
    ].includes(node.type) &&
    "children" in node
  ) {
    for (const child of node.children)
      visitHtml(child as PhrasingContent, open);
  }
}

// MDAST leaves unresolved references as text, including inline formatting in
// image labels. Recognize only complete reference-image sequences here.
function referenceImagesOnly(
  source: string,
  offset: number,
  codeSpans: ReadonlyMap<number, number>,
): boolean {
  let cursor = 0;
  let images = 0;
  const bracket = (nested: boolean): boolean => {
    let depth = 1;
    cursor += 1;
    while (cursor < source.length) {
      const codeEnd = nested ? codeSpans.get(offset + cursor) : undefined;
      if (codeEnd !== undefined) {
        cursor = codeEnd - offset;
        continue;
      }
      const character = source[cursor++];
      if (character === "\\") cursor += 1;
      else if (character === "[") {
        if (!nested) return false;
        depth += 1;
      } else if (character === "]" && --depth === 0) return true;
    }
    return false;
  };
  while (cursor < source.length) {
    while (/[ \t\n]/.test(source[cursor] ?? "")) cursor += 1;
    if (cursor === source.length) break;
    if (source[cursor] !== "!" || source[cursor + 1] !== "[") return false;
    cursor += 1;
    if (!bracket(true)) return false;
    if (source[cursor] === "[" && !bracket(false)) return false;
    images += 1;
  }
  return images > 0;
}

function imageOnly(
  node: RootContent | PhrasingContent,
  source: string,
): boolean {
  let image = false;
  const codeSpans = new Map<number, number>();
  const collectCode = (child: RootContent | PhrasingContent): void => {
    if (child.type === "inlineCode")
      codeSpans.set(child.position!.start.offset!, child.position!.end.offset!);
    else if ("children" in child)
      for (const descendant of child.children)
        collectCode(descendant as PhrasingContent);
  };
  collectCode(node);
  const visit = (child: RootContent | PhrasingContent): boolean => {
    if (
      child.type === "image" ||
      child.type === "imageReference" ||
      (child.type === "html" && /^<img\b/i.test(child.value))
    ) {
      image = true;
      return true;
    }
    if (child.type === "text") {
      if (!child.value.trim()) return true;
      // Generated GFM autolink text is ordinary content without a source range.
      if (!child.position) return false;
      const raw = source.slice(
        child.position!.start.offset!,
        child.position!.end.offset!,
      );
      if (referenceImagesOnly(raw, child.position!.start.offset!, codeSpans)) {
        image = true;
        return true;
      }
      return false;
    }
    if (
      ![
        "paragraph",
        "strong",
        "emphasis",
        "delete",
        "link",
        "linkReference",
      ].includes(child.type) ||
      !("children" in child)
    )
      return false;
    const first = child.children[0],
      last = child.children.at(-1);
    if (
      first?.position &&
      last?.position &&
      referenceImagesOnly(
        source.slice(first.position!.start.offset!, last.position!.end.offset!),
        first.position!.start.offset!,
        codeSpans,
      )
    ) {
      image = true;
      return true;
    }
    return child.children.every((descendant) =>
      visit(descendant as PhrasingContent),
    );
  };
  return visit(node) && image;
}

function ordinary(node: RootContent, source: string): boolean {
  if (node.type !== "paragraph" && node.type !== "heading") return false;
  const from = node.position!.start.offset!,
    to = node.position!.end.offset!;
  return (
    !imageOnly(node, source) &&
    !/^\s*!\[\[[\s\S]*?\]\]\s*$/.test(source.slice(from, to))
  );
}

function markSide(node: RootContent, className: string): void {
  node.data ??= {};
  const properties = (node.data.hProperties ??= {});
  const classes = properties.className;
  properties.className = [
    ...(Array.isArray(classes) ? classes : []),
    className,
  ];
}

function spacingRows(
  kind: ParagraphRunKind,
  from: number,
  to: number,
): Paragraph[] {
  return partitionParagraphRun({ kind, from, to, explicitAnchors: [] })!
    .rows.filter((row) => row.kind !== "folded")
    .map((row) => ({
      type: "paragraph",
      children: [],
      data: {
        hName: "div",
        hProperties: {
          className: [row.kind === "editable" ? READING_EMPTY : READING_GAP],
          ariaHidden: "true",
        },
      },
    }));
}

function sourceSpacingRows(
  source: string,
  from: number,
  to: number,
): Paragraph[] {
  const rows: Paragraph[] = [];
  let cursor = from;
  const appendRun = (end: number): void => {
    if (end <= cursor) return;
    if (!/^\n+$/.test(source.slice(cursor, end))) return;
    const kind =
      cursor === 0
        ? end === source.length
          ? "document"
          : "leading"
        : end === source.length
          ? "trailing"
          : "middle";
    if (kind !== "middle" || end - cursor >= 2)
      rows.push(...spacingRows(kind, cursor, end));
  };
  for (const match of source
    .slice(from, to)
    .matchAll(/(^|\n)([ \t]+)(?=\n|$)/g)) {
    const start = from + match.index + match[1].length;
    const end = start + match[2].length;
    if (
      (start !== 0 && source[start - 1] !== "\n") ||
      (end !== source.length && source[end] !== "\n")
    )
      continue;
    appendRun(start);
    rows.push({
      type: "paragraph",
      children: [{ type: "text", value: match[2] }],
      data: {
        hName: "div",
        hProperties: { className: [READING_WHITESPACE], ariaHidden: "true" },
      },
    });
    cursor = end;
  }
  appendRun(to);
  return rows;
}

export function applyReadingParagraphSpacing(tree: Root, source: string): void {
  if (tree.children.length === 0) {
    if (/^\n*$/.test(source))
      tree.children = spacingRows("document", 0, source.length);
    else if (/^[\n \t]*$/.test(source))
      tree.children = sourceSpacingRows(source, 0, source.length);
    return;
  }
  const open: string[] = [];
  const blocks = tree.children.map((node) => {
    const before = ordinary(node, source) && open.length === 0;
    visitHtml(node, open);
    if (before && node.type === "paragraph" && open.length === 0)
      markSide(node, READING_PARAGRAPH);
    let from = node.position!.start.offset!,
      to = node.position!.end.offset!;
    const rowStart = source.lastIndexOf("\n", from - 1) + 1;
    const newline = source.indexOf("\n", to);
    const rowEnd = newline === -1 ? source.length : newline;
    // MDAST omits ordinary row indentation and trailing spaces from offsets;
    // those characters belong to the block, not a separate blank source row.
    if (/^[ \t]*$/.test(source.slice(rowStart, from))) from = rowStart;
    if (/^[ \t]*$/.test(source.slice(to, rowEnd))) to = rowEnd;
    return {
      node,
      from,
      to,
      before,
      after: ordinary(node, source) && open.length === 0,
    };
  });
  const insertions = new Map<number, Paragraph[]>();
  const first = blocks[0];
  const firstFrom = first.from;
  if (first.before && /^[\n \t]+$/.test(source.slice(0, firstFrom))) {
    insertions.set(0, sourceSpacingRows(source, 0, firstFrom));
    markSide(first.node, READING_SPACING_BEFORE);
  }
  for (let index = 1; index < blocks.length; index++) {
    const left = blocks[index - 1],
      right = blocks[index];
    const from = left.to,
      to = right.from;
    if (
      !left.after ||
      !right.before ||
      !/^[\n \t]+$/.test(source.slice(from, to))
    )
      continue;
    const rows = sourceSpacingRows(source, from, to);
    if (rows.length === 0) continue;
    if (left.node.type === "paragraph" && right.node.type === "paragraph") {
      for (const row of rows) {
        const classes = row.data?.hProperties?.className;
        if (Array.isArray(classes) && classes.includes(READING_GAP))
          markSide(row, READING_BODY_GAP);
      }
    }
    insertions.set(index, rows);
    markSide(left.node, READING_SPACING_AFTER);
    markSide(right.node, READING_SPACING_BEFORE);
  }
  const last = blocks.at(-1)!;
  const lastTo = last.to;
  if (last.after && /^[\n \t]+$/.test(source.slice(lastTo))) {
    insertions.set(
      blocks.length,
      sourceSpacingRows(source, lastTo, source.length),
    );
    markSide(last.node, READING_SPACING_AFTER);
  }
  tree.children = blocks.flatMap(({ node }, index) => [
    ...(insertions.get(index) ?? []),
    node,
  ]);
  tree.children.push(...(insertions.get(blocks.length) ?? []));
}

export const remarkParagraphSpacing: Plugin<[], Root> = () => (tree, file) => {
  applyReadingParagraphSpacing(tree, String(file.value));
};
