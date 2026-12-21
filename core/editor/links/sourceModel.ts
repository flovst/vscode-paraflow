import type { Text } from "@codemirror/state";
import { documentText } from "../../markdown/documentText";
import type { SyntaxNode, Tree } from "@lezer/common";
import { decodeString } from "micromark-util-decode-string";
import { editorFrontmatter } from "../../markdown/frontmatter";
import { inlineHtmlElementRanges } from "../../markdown/inlineHtml";
import { parseWikiLinks } from "../../preview/wikiLinks";
import {
  calloutBodyAllowsRange,
  calloutForQuote,
  calloutSourceIndex,
} from "../features/callout/sourceModel";

interface Range {
  readonly from: number;
  readonly to: number;
}

export interface SourceLink extends Range {
  readonly label: Range;
  readonly kind: "markdown" | "reference" | "autolink" | "wiki";
  readonly destination: string;
}

export interface SourceLinkIndex {
  readonly doc: Text;
  readonly tree: Tree;
  readonly links: readonly SourceLink[];
}

const indices = new WeakMap<Text, SourceLinkIndex>();

const literalOwners = new Set([
  "FencedCode",
  "CodeBlock",
  "InlineCode",
  "MathInline",
  "MathBlock",
  "HTMLBlock",
  "HTMLTag",
  "FootnoteDefinition",
  "Image",
]);

const wikiLiteralOwners = new Set([
  "InlineCode",
  "MathInline",
  "MathBlock",
  "Image",
  "Autolink",
  "URL",
  "LinkTitle",
  "HTMLTag",
]);

function contains(outer: Range, inner: Range): boolean {
  return outer.from <= inner.from && inner.to <= outer.to;
}

function intersects(left: Range, right: Range): boolean {
  return left.from < right.to && right.from < left.to;
}

function referenceKey(source: string): string {
  return source
    .replace(/[\t\n\r ]+/g, " ")
    .replace(/^ | $/g, "")
    .toLowerCase()
    .toUpperCase();
}

function destination(doc: Text, url: SyntaxNode): string {
  const angle = doc.sliceString(url.from, url.from + 1) === "<";
  return decodeString(
    doc.sliceString(url.from + (angle ? 1 : 0), url.to - (angle ? 1 : 0)),
  );
}

function autolinkDestination(source: string): string {
  if (source.startsWith("www.")) return `http://${source}`;
  if (!/^[a-z][a-z\d+.-]*:/i.test(source) && source.includes("@"))
    return `mailto:${source}`;
  return source;
}

function nestedNodes(node: SyntaxNode): SyntaxNode[] {
  const result: SyntaxNode[] = [];
  const visit = (parent: SyntaxNode): void => {
    for (let child = parent.firstChild; child; child = child.nextSibling) {
      result.push(child);
      visit(child);
    }
  };
  visit(node);
  return result;
}

function referenceText(source: string, node: SyntaxNode, range: Range): string {
  let from = range.from;
  let result = "";
  for (const mark of nestedNodes(node)) {
    if (mark.name !== "QuoteMark" || !contains(range, mark)) continue;
    result += source.slice(from, mark.from);
    from = mark.to;
  }
  return result + source.slice(from, range.to);
}

/** Uses the caller's current editor tree; offsets remain in the original Text. */
export function buildSourceLinkIndex(doc: Text, tree: Tree): SourceLinkIndex {
  const cached = indices.get(doc);
  if (cached?.tree === tree) return cached;

  const source = documentText(doc);
  const metadata = editorFrontmatter({
    length: doc.length,
    read: (from, to) => doc.sliceString(from, to),
  });
  const rawHtml = inlineHtmlElementRanges(tree.topNode, source);
  const callouts = calloutSourceIndex(doc, tree);
  const definitions = new Map<string, string>();
  const scopes: SyntaxNode[] = [];
  const candidates: SyntaxNode[] = [];

  const visit = (node: SyntaxNode, inCalloutBody: boolean): void => {
    if (
      literalOwners.has(node.name) ||
      (node.name !== "Document" && metadata && node.from < metadata.to) ||
      rawHtml.some((range) => contains(range, node))
    )
      return;
    if (node.name === "Blockquote") {
      const callout = calloutForQuote(callouts, node.from);
      if (callout && !callout.header) return;
      inCalloutBody ||= callout !== null;
    }
    if (inCalloutBody && /^(?:ATX|Setext)Heading[1-6]$/.test(node.name)) return;
    if (
      node.name === "Paragraph" &&
      /^\s*(?:\[\^[^\]\r\n]+\]:|:::(?:\s|$))/.test(
        source.slice(node.from, node.to),
      )
    )
      return;

    if (node.name === "LinkReference") {
      if (!calloutBodyAllowsRange(callouts, node)) return;
      const label = node.getChild("LinkLabel")!;
      const key = referenceKey(
        referenceText(source, label, {
          from: label.from + 1,
          to: label.to - 1,
        }),
      );
      const url = node.getChild("URL");
      if (url && !definitions.has(key))
        definitions.set(key, destination(doc, url));
      return;
    }
    if (
      node.name === "Paragraph" ||
      node.name === "TableCell" ||
      /^(?:ATX|Setext)Heading[1-6]$/.test(node.name)
    )
      scopes.push(node);
    if (
      node.name === "Link" ||
      node.name === "Autolink" ||
      node.name === "URL"
    ) {
      if (calloutBodyAllowsRange(callouts, node)) candidates.push(node);
      return;
    }
    for (let child = node.firstChild; child; child = child.nextSibling)
      visit(child, inCalloutBody);
  };
  visit(tree.topNode, false);

  const wikiLinks: SourceLink[] = [];
  for (const scope of scopes) {
    const nested = nestedNodes(scope);
    const excluded = nested.filter((node) => wikiLiteralOwners.has(node.name));
    const markdownLinks = nested.filter((node) => node.name === "Link");
    for (const token of parseWikiLinks(source.slice(scope.from, scope.to))) {
      const from = scope.from + token.from;
      const to = scope.from + token.to;
      const syntax = { from, to };
      const innerLink = markdownLinks.some(
        (node) => node.from === from + 1 && node.to === to - 1,
      );
      const escaped = /\\[\\*_`<>&~]/.test(source.slice(from, to));
      if (
        (!innerLink && !escaped) ||
        !calloutBodyAllowsRange(callouts, syntax) ||
        [...excluded, ...rawHtml].some((range) => intersects(range, syntax)) ||
        markdownLinks.some(
          (node) =>
            contains(node, syntax) &&
            (node.from !== from + 1 || node.to !== to - 1),
        )
      )
        continue;
      let semanticToken = token;
      if (scope.name === "TableCell") {
        // Reading receives GFM pipe unescaping before Markdown text decoding.
        const decoded = decodeString(
          source.slice(from, to).replaceAll("\\|", "|"),
        );
        const parsed = parseWikiLinks(decoded, { decodeEscapes: false })[0];
        if (parsed?.from !== 0 || parsed.to !== decoded.length) continue;
        semanticToken = parsed;
      }
      const bodyFrom = from + 2;
      const body = source.slice(bodyFrom, to - 2);
      const separator = body.indexOf("|");
      const target = body.slice(0, separator < 0 ? body.length : separator);
      const heading = target.indexOf("#");
      const basenameTo = heading <= 0 ? target.length : heading;
      const basenameFrom =
        heading === 0 ? 0 : target.lastIndexOf("/", basenameTo - 1) + 1;
      wikiLinks.push({
        ...syntax,
        label: {
          from: bodyFrom + (separator < 0 ? basenameFrom : separator + 1),
          to: separator < 0 ? bodyFrom + basenameTo : to - 2,
        },
        kind: "wiki",
        destination:
          semanticToken.target +
          (semanticToken.heading === undefined
            ? ""
            : `#${semanticToken.heading}`),
      });
    }
  }

  wikiLinks.sort((left, right) => left.from - right.from);
  const wikiIndex = { doc, tree, links: wikiLinks };
  const links = [...wikiLinks];
  for (const node of candidates) {
    const wiki = sourceLinkAt(wikiIndex, node.from);
    if (wiki && contains(wiki, node)) continue;
    if (node.name === "Autolink" || node.name === "URL") {
      const url = node.name === "URL" ? node : node.getChild("URL")!;
      links.push({
        from: node.from,
        to: node.to,
        label: { from: url.from, to: url.to },
        kind: "autolink",
        destination: autolinkDestination(source.slice(url.from, url.to)),
      });
      continue;
    }
    const markers = node.getChildren("LinkMark");
    const label = { from: markers[0].to, to: markers[1].from };
    if (source.slice(label.from, label.from + 1) === "^") continue;
    const url = node.getChild("URL");
    const inline =
      markers.length > 2 &&
      source.slice(markers[2].from, markers[2].to) === "(";
    if (url || inline) {
      links.push({
        from: node.from,
        to: node.to,
        label,
        kind: "markdown",
        destination: url ? destination(doc, url) : "",
      });
      continue;
    }
    const reference = node.getChild("LinkLabel");
    const identifier =
      reference && reference.to - reference.from > 2
        ? referenceText(source, reference, {
            from: reference.from + 1,
            to: reference.to - 1,
          })
        : referenceText(source, node, label);
    const target = definitions.get(referenceKey(identifier));
    if (target !== undefined)
      links.push({
        from: node.from,
        to: node.to,
        label,
        kind: "reference",
        destination: target,
      });
  }
  links.sort((left, right) => left.from - right.from);
  const index = { doc, tree, links };
  indices.set(doc, index);
  return index;
}

/** Half-open syntax hit; a cell caller must also check syntax and label bounds. */
export function sourceLinkAt(
  index: SourceLinkIndex,
  position: number,
): SourceLink | null {
  let low = 0;
  let high = index.links.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (index.links[middle].from <= position) low = middle + 1;
    else high = middle;
  }
  const link = index.links[low - 1];
  return link && position < link.to ? link : null;
}
