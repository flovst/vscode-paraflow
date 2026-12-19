import { htmlLanguage } from "@codemirror/lang-html";
import type { SyntaxNode } from "@lezer/common";
import { decodeHTMLStrict } from "entities";
import { editorFrontmatter } from "./frontmatter";
import { inlineHtmlElementRanges, type SyntaxNodeLike } from "./inlineHtml";

interface HtmlRange {
  readonly from: number;
  readonly to: number;
}

const inlineTags = [
  "u",
  "sub",
  "sup",
  "kbd",
  "mark",
  "strong",
  "em",
  "b",
  "i",
  "code",
  "s",
] as const;

type InlineTag = (typeof inlineTags)[number];
export type HtmlTagName =
  | InlineTag
  | "details"
  | "summary"
  | "p"
  | "div"
  | "br"
  | "hr";

export interface HtmlSourceText extends HtmlRange {
  readonly kind: "text";
  readonly value: string;
}

export interface HtmlSourceElement extends HtmlRange {
  readonly kind: "element";
  readonly tag: HtmlTagName;
  readonly opening: HtmlRange;
  readonly closing: HtmlRange;
  readonly open: boolean;
  readonly children: readonly HtmlSourceNode[];
}

export type HtmlSourceNode = HtmlSourceText | HtmlSourceElement;

export interface HtmlSourceModel {
  readonly inline: readonly HtmlSourceElement[];
  readonly blocks: readonly HtmlSourceElement[];
}

const isInlineTag = (name: string): name is InlineTag =>
  (inlineTags as readonly string[]).includes(name);

function textParts(raw: string, from: number): HtmlSourceText[] {
  const parts: HtmlSourceText[] = [];
  let cursor = 0;
  const append = (start: number, value: string, length = value.length) => {
    if (length)
      parts.push({
        kind: "text",
        from: from + start,
        to: from + start + length,
        value,
      });
  };
  for (const match of raw.matchAll(
    /&(?:#[0-9]+|#[xX][\da-fA-F]+|[a-zA-Z][a-zA-Z\d]*);/g,
  )) {
    const decoded = decodeHTMLStrict(match[0]);
    if (decoded === match[0]) continue;
    append(cursor, raw.slice(cursor, match.index));
    append(match.index, decoded, match[0].length);
    cursor = match.index + match[0].length;
  }
  append(cursor, raw.slice(cursor));
  return parts;
}

function decodeElement(
  node: SyntaxNode,
  source: string,
  offset: number,
  admitTags: ((range: HtmlRange) => boolean) | null,
  parent: HtmlTagName | null = null,
  depth = 0,
): HtmlSourceElement | null {
  if (node.name !== "Element" || depth >= 128) return null;
  const first = node.firstChild;
  const last = node.lastChild;
  if (!admitTags && first?.name === "SelfClosingTag") {
    const raw = source.slice(first.from + offset, first.to + offset);
    const tag = /^<(br|hr)[\t \r\n]*\/?\s*>$/i.exec(raw)?.[1]?.toLowerCase();
    if (tag === "br" || tag === "hr") {
      const from = first.from + offset;
      const to = first.to + offset;
      return {
        kind: "element",
        tag,
        from,
        to,
        opening: { from, to },
        closing: { from: to, to },
        open: false,
        children: [],
      };
    }
  }
  if (first?.name !== "OpenTag" || last?.name !== "CloseTag") return null;

  const opening = { from: first.from + offset, to: first.to + offset };
  const closing = { from: last.from + offset, to: last.to + offset };
  if (admitTags && (!admitTags(opening) || !admitTags(closing))) return null;

  const rawOpening = source.slice(opening.from, opening.to);
  const rawClosing = source.slice(closing.from, closing.to);
  // Inline replacements share the source line with prose and other decorations.
  if (admitTags && (/[\r\n]/.test(rawOpening) || /[\r\n]/.test(rawClosing)))
    return null;
  const startToken = /^<([a-z]+)([\t \r\n]+[^>]*?)?[\t \r\n]*>$/i.exec(
    rawOpening,
  );
  const endToken = /^<\/([a-z]+)[\t \r\n]*>$/i.exec(rawClosing);
  const tag = startToken?.[1]?.toLowerCase();
  if (!tag || endToken?.[1]?.toLowerCase() !== tag) return null;
  const attribute = startToken?.[2]?.trim();
  const open = Boolean(attribute);
  if (
    attribute &&
    (tag !== "details" ||
      !/^open(?:[\t ]*=[\t ]*(?:"(?:open)?"|'(?:open)?'|open))?$/i.test(
        attribute,
      ))
  )
    return null;
  if (!isInlineTag(tag)) {
    if (
      admitTags ||
      (tag !== "summary" && tag !== "details" && tag !== "p" && tag !== "div")
    )
      return null;
    if (tag === "summary" && parent !== "details") return null;
    if (parent !== null && parent !== "details" && parent !== "div")
      return null;
  }

  const children: HtmlSourceNode[] = [];
  let cursor = opening.to;
  for (
    let child = first.nextSibling;
    child && child.from < last.from;
    child = child.nextSibling
  ) {
    if (child.from + offset !== cursor) return null;
    if (child.name === "Element") {
      const element = decodeElement(
        child,
        source,
        offset,
        admitTags,
        tag,
        depth + 1,
      );
      if (!element) return null;
      children.push(element);
    } else if (child.name === "Comment") {
      if (!/^<!--[\s\S]*-->$/.test(source.slice(cursor, child.to + offset)))
        return null;
    } else if (
      !/^(?:Text|EntityReference|CharacterReference|InvalidEntity)$/.test(
        child.name,
      )
    ) {
      return null;
    } else {
      let to = child.to + offset;
      // Merge HTML text tokens before decoding references, retaining exact source spans.
      while (
        child.nextSibling?.from === to - offset &&
        /^(?:Text|EntityReference|CharacterReference|InvalidEntity)$/.test(
          child.nextSibling.name,
        )
      ) {
        child = child.nextSibling;
        to = child.to + offset;
      }
      children.push(...textParts(source.slice(cursor, to), cursor));
    }
    cursor = child.to + offset;
  }
  if (cursor !== closing.from) return null;
  if (tag === "details") {
    const content = children.filter(
      (child) => child.kind === "element" || /\S/.test(child.value),
    );
    if (
      content[0]?.kind !== "element" ||
      content[0].tag !== "summary" ||
      content
        .slice(1)
        .some((child) => child.kind === "element" && child.tag === "summary")
    )
      return null;
  }

  return {
    kind: "element",
    tag,
    from: opening.from,
    to: closing.to,
    opening,
    closing,
    open,
    children,
  };
}

export function buildHtmlSource(
  tree: SyntaxNodeLike,
  source: string,
): HtmlSourceModel {
  const inline: HtmlSourceElement[] = [];
  const blocks: HtmlSourceElement[] = [];
  if (!source.includes("<")) return { inline, blocks };

  const metadataEnd =
    editorFrontmatter({
      length: source.length,
      read: (from, to) => source.slice(from, to),
    })?.to ?? 0;
  const inlineTokens = new Map<number, { to: number; inContainer: boolean }>();
  const collectInlineTags = (
    node: SyntaxNodeLike,
    inContainer: boolean,
  ): void => {
    if (
      /^(?:InlineCode|MathInline|MathBlock|Link|LinkReference|URL|Image|Autolink)$/.test(
        node.name,
      )
    )
      return;
    if (node.name === "HTMLTag")
      inlineTokens.set(node.from, { to: node.to, inContainer });
    for (let child = node.firstChild; child; child = child.nextSibling)
      collectInlineTags(child, inContainer);
  };
  const visit = (node: SyntaxNodeLike, inContainer = false): void => {
    if (node.to <= metadataEnd) return;
    if (/^(?:Paragraph|(?:ATX|Setext)Heading[1-6])$/.test(node.name)) {
      collectInlineTags(node, inContainer);
    } else if (
      /^(?:Document|Blockquote|BulletList|OrderedList|ListItem)$/.test(
        node.name,
      )
    ) {
      for (let child = node.firstChild; child; child = child.nextSibling)
        visit(child, node.name !== "Document");
    }
  };
  visit(tree);
  if (inlineTokens.size) {
    const ranges = inlineHtmlElementRanges(tree, source).sort(
      (a, b) => a.from - b.from || b.to - a.to,
    );
    let coveredUntil = metadataEnd;
    for (const range of ranges) {
      if (range.from < coveredUntil) continue;
      coveredUntil = range.to;
      const start = inlineTokens.get(range.from);
      const raw = source.slice(range.from, range.to);
      if (!start || (start.inContainer && raw.includes("\n"))) continue;
      const root = htmlLanguage.parser.parse(raw).topNode.firstChild;
      if (!root || root.from !== 0 || root.to !== raw.length) continue;
      const owner = decodeElement(
        root,
        source,
        range.from,
        ({ from, to }) => inlineTokens.get(from)?.to === to,
      );
      if (owner) inline.push(owner);
    }
  }

  for (let block = tree.firstChild; block; block = block.nextSibling) {
    if (block.name !== "HTMLBlock" || block.from < metadataEnd) continue;
    const start = block.from;
    while (
      block.nextSibling?.name === "HTMLBlock" &&
      /^\s*$/.test(source.slice(block.to, block.nextSibling.from))
    )
      block = block.nextSibling;
    const html = htmlLanguage.parser.parse(source.slice(start, block.to));
    for (let node = html.topNode.firstChild; node; node = node.nextSibling) {
      if (node.name !== "Element") continue;
      const from = node.from + start;
      const to = node.to + start;
      const before = source.slice(source.lastIndexOf("\n", from - 1) + 1, from);
      const lineEnd = source.indexOf("\n", to);
      const after = source.slice(to, lineEnd < 0 ? source.length : lineEnd);
      if (!/^ {0,3}$/.test(before) || !/^[\t \r]*$/.test(after)) continue;
      const owner = decodeElement(node, source, start, null);
      if (
        owner &&
        (owner.tag === "details" ||
          owner.tag === "p" ||
          owner.tag === "div" ||
          owner.tag === "hr")
      )
        blocks.push(owner);
    }
  }

  return { inline, blocks };
}
