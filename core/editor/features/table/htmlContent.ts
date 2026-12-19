import { htmlLanguage } from "@codemirror/lang-html";
import { IterMode, type SyntaxNode } from "@lezer/common";
import { decodeHTML, decodeHTMLAttribute } from "entities";
import type { HtmlTableGrid } from "./htmlGrid";
import {
  maskHtmlTablePrefixes,
  type HtmlTableAttribute,
  type HtmlTableCell,
  type HtmlTableGroup,
  type HtmlTableRow,
} from "./htmlSource";
import type { TableRange } from "./sourceModel";
import {
  resolveMarkdownTarget,
  type MarkdownTarget,
  type ResourceContext,
} from "../../../preview/resourceResolver";

export interface HtmlContentAttribute {
  readonly name: string;
  readonly value: string;
}
export interface HtmlContentStyle {
  readonly property: string;
  readonly value: string;
}
interface HtmlContentPresentation {
  readonly attributes: readonly HtmlContentAttribute[];
  readonly styles: readonly HtmlContentStyle[];
}
export interface HtmlContentText {
  readonly kind: "text";
  readonly syntax: TableRange;
  readonly value: string;
}
export interface HtmlContentElement extends HtmlContentPresentation {
  readonly kind: "element";
  readonly syntax: TableRange;
  readonly body: TableRange;
  readonly tag: string;
  readonly children: readonly HtmlContentNode[];
  readonly target?: Exclude<MarkdownTarget, { kind: "blocked" }>;
}
export type HtmlContentNode = HtmlContentText | HtmlContentElement;
export interface HtmlTableCellContent extends HtmlContentPresentation {
  readonly cell: HtmlTableCell;
  readonly children: readonly HtmlContentNode[];
}
export interface HtmlTableRowContent extends HtmlContentPresentation {
  readonly row: HtmlTableRow;
  readonly cells: readonly HtmlTableCellContent[];
}
export interface HtmlTableGroupContent extends HtmlContentPresentation {
  readonly group: HtmlTableGroup;
  readonly rows: readonly HtmlTableRowContent[];
}
export interface HtmlTableContent extends HtmlContentPresentation {
  readonly grid: HtmlTableGrid;
  readonly groups: readonly HtmlTableGroupContent[];
}
export type HtmlTableContentRejection =
  | "element"
  | "attribute"
  | "style"
  | "url"
  | "content"
  | "capacity";
export type HtmlTableContentResult =
  | { readonly kind: "table"; readonly content: HtmlTableContent }
  | { readonly kind: "opaque"; readonly reason: HtmlTableContentRejection };

const inlineTags = new Set(
  "br strong b em i s del strike u code a span mark sub sup".split(" "),
);
const textNodes = new Set([
  "Text",
  "EntityReference",
  "CharacterReference",
  "InvalidEntity",
]);
function hasControls(value: string, allowTextWhitespace: boolean): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (allowTextWhitespace && (code === 9 || code === 10 || code === 13))
      continue;
    if (code < 32 || (code >= 127 && code <= 159)) return true;
  }
  return false;
}
const asciiTrim = (value: string) =>
  value.replace(/^[ \t\r\n\f]+|[ \t\r\n\f]+$/g, "");
const lower = (value: string) =>
  value.replace(/[A-Z]/g, (c) => c.toLowerCase());
// Entity-produced CR is significant, so normalization must precede decoding.
const literalNewlines = (value: string) => value.replace(/\r\n?/g, "\n");
const enumStyles: Readonly<Record<string, readonly string[]>> = {
  "text-align": "left center right justify start end".split(" "),
  "vertical-align": "top middle bottom baseline".split(" "),
  "font-weight":
    "normal bold bolder lighter 100 200 300 400 500 600 700 800 900".split(" "),
  "font-style": "normal italic oblique".split(" "),
  "white-space": "normal pre pre-wrap pre-line break-spaces".split(" "),
};
const fontSizes = new Set(
  "xx-small x-small small medium large x-large xx-large xxx-large smaller larger".split(
    " ",
  ),
);
const colors = new Set(
  "black silver gray white maroon red purple fuchsia green lime olive yellow navy blue teal aqua orange rebeccapurple transparent currentcolor".split(
    " ",
  ),
);

function safeStyleValue(property: string, value: string): boolean {
  if (Object.hasOwn(enumStyles, property))
    return enumStyles[property].includes(value);
  if (property === "text-decoration-line") {
    if (value === "none") return true;
    const parts = value.split(" ");
    return (
      parts.every((part) =>
        ["underline", "overline", "line-through"].includes(part),
      ) && new Set(parts).size === parts.length
    );
  }
  if (property === "font-size")
    return (
      fontSizes.has(value) ||
      /^(?:\d+(?:\.\d+)?|\.\d+)(?:px|em|rem|%)$/.test(value)
    );
  if (property === "color" || property === "background-color")
    return (
      colors.has(value) ||
      /^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/.test(value)
    );
  return false;
}

export function parseHtmlTableStyles(value: string): HtmlContentStyle[] | null {
  if (
    /[^\x20-\x7e\t\r\n\f]/.test(value) ||
    /[\\'"(){}@!]/.test(value) ||
    value.includes("/*")
  )
    return null;
  const styles: HtmlContentStyle[] = [],
    names = new Set<string>();
  for (const declaration of value.split(";")) {
    const trimmed = asciiTrim(declaration);
    if (!trimmed) continue;
    const parts = trimmed.split(":");
    if (parts.length !== 2) return null;
    const property = lower(asciiTrim(parts[0])),
      safeValue = lower(asciiTrim(parts[1])).replace(/[ \t\r\n\f]+/g, " ");
    if (names.has(property) || !safeStyleValue(property, safeValue))
      return null;
    names.add(property);
    styles.push({ property, value: safeValue });
  }
  return styles;
}

function childNodes(node: SyntaxNode): SyntaxNode[] {
  const cursor = node.cursor(IterMode.IgnoreMounts),
    result: SyntaxNode[] = [];
  if (cursor.firstChild())
    do {
      result.push(cursor.node);
    } while (cursor.nextSibling());
  return result;
}

class ContentRejection {
  constructor(readonly reason: HtmlTableContentRejection) {}
}
function reject(reason: HtmlTableContentRejection): never {
  throw new ContentRejection(reason);
}

export function admitHtmlTableContent(
  grid: HtmlTableGrid,
  resourceContext: ResourceContext,
): HtmlTableContentResult {
  const { table } = grid,
    offset = table.syntax.from;
  const raw = maskHtmlTablePrefixes(
    table.source.sliceString(offset, table.syntax.to),
    table.continuationPrefix,
  )!;
  const tree = htmlLanguage.parser.parse(raw);
  const elements = new Map<number, SyntaxNode>();
  const cursor = tree.cursor(IterMode.IgnoreMounts);
  do {
    if (cursor.name === "Element")
      elements.set(cursor.from + offset, cursor.node);
  } while (cursor.next());
  const slice = (range: TableRange) => raw.slice(range.from, range.to);
  const absolute = (range: TableRange): TableRange => ({
    from: range.from + offset,
    to: range.to + offset,
  });

  function presentation(
    tag: string,
    sourceAttributes: readonly HtmlTableAttribute[],
  ): HtmlContentPresentation & { target?: HtmlContentElement["target"] } {
    const attributes: HtmlContentAttribute[] = [],
      styles: HtmlContentStyle[] = [];
    let target: HtmlContentElement["target"];
    for (const attr of sourceAttributes) {
      const { name } = attr;
      if (tag === "br" || attr.value === null) reject("attribute");
      if (
        (tag === "td" || tag === "th") &&
        (name === "rowspan" || name === "colspan")
      )
        continue;
      if (
        !["title", "lang", "dir", "style"].includes(name) &&
        !(tag === "th" && ["scope", "abbr"].includes(name)) &&
        !(tag === "a" && name === "href")
      )
        reject("attribute");
      const value = decodeHTMLAttribute(literalNewlines(attr.value));
      if (name === "href") {
        const href = value.replace(/^ +| +$/g, "");
        if (hasControls(attr.value, false) || hasControls(href, false) || !href)
          reject("url");
        const resolved = resolveMarkdownTarget(href, resourceContext);
        if (resolved.kind === "blocked") reject("url");
        target = resolved;
      } else if (hasControls(attr.value, true) || hasControls(value, true))
        reject("content");
      if (name === "style") {
        const parsed = parseHtmlTableStyles(value);
        if (parsed === null) reject("style");
        styles.push(...parsed);
        continue;
      }
      if (
        (name === "lang" && !/^[A-Za-z0-9-]+$/.test(value)) ||
        (name === "dir" && !["ltr", "rtl", "auto"].includes(value)) ||
        (name === "scope" &&
          !["row", "col", "rowgroup", "colgroup"].includes(value))
      )
        reject("attribute");
      attributes.push({ name, value });
    }
    return target === undefined
      ? { attributes, styles }
      : { attributes, styles, target };
  }

  function nestedAttributes(open: SyntaxNode): HtmlTableAttribute[] {
    return childNodes(open)
      .filter((node) => node.name === "Attribute")
      .map((node) => {
        const parts = childNodes(node),
          valueNode = parts[2];
        const valueSyntax = !valueNode
          ? null
          : valueNode.name === "AttributeValue"
            ? { from: valueNode.from + 1, to: valueNode.to - 1 }
            : valueNode;
        return {
          name: lower(slice(parts[0])),
          syntax: absolute(node),
          valueSyntax: valueSyntax && absolute(valueSyntax),
          value: valueSyntax && slice(valueSyntax),
        };
      });
  }

  function contentNodes(
    nodes: readonly SyntaxNode[],
    parent: string,
    depth: number,
    inLink: boolean,
  ): HtmlContentNode[] {
    const result: HtmlContentNode[] = [];
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (textNodes.has(node.name)) {
        let to = node.to;
        // Lezer token boundaries do not define HTML entity decode boundaries.
        while (
          i + 1 < nodes.length &&
          nodes[i + 1].from === to &&
          textNodes.has(nodes[i + 1].name)
        )
          to = nodes[++i].to;
        const original = raw.slice(node.from, to),
          value = decodeHTML(literalNewlines(original));
        if (hasControls(original, true) || hasControls(value, true))
          reject("content");
        result.push({
          kind: "text",
          syntax: absolute({ from: node.from, to }),
          value,
        });
        continue;
      }
      if (node.name !== "Element" || parent === "code") reject("element");
      const parts = childNodes(node),
        open = parts[0];
      const tag = lower(
        slice(childNodes(open).find((part) => part.name === "TagName")!),
      );
      if (
        (!inlineTags.has(tag) && !(tag === "p" && parent === "cell")) ||
        (tag === "a" && inLink)
      )
        reject("element");
      if (depth >= 128) reject("capacity");
      const display = presentation(tag, nestedAttributes(open));
      result.push({
        kind: "element",
        syntax: absolute(node),
        body: absolute({
          from: open.to,
          to: tag === "br" ? open.to : parts[parts.length - 1].from,
        }),
        tag,
        ...display,
        children: contentNodes(
          tag === "br" ? [] : parts.slice(1, -1),
          tag,
          depth + 1,
          inLink || tag === "a",
        ),
      });
    }
    return result;
  }

  try {
    const display = presentation("table", table.attributes);
    const groups = table.groups.map(
      (group): HtmlTableGroupContent => ({
        group,
        ...presentation(group.kind, group.attributes),
        rows: group.rows.map(
          (row): HtmlTableRowContent => ({
            row,
            ...presentation("tr", row.attributes),
            cells: row.cells.map((cell): HtmlTableCellContent => {
              const parts = childNodes(elements.get(cell.syntax.from)!);
              return {
                cell,
                ...presentation(cell.role, cell.attributes),
                children: contentNodes(parts.slice(1, -1), "cell", 0, false),
              };
            }),
          }),
        ),
      }),
    );
    return { kind: "table", content: { grid, ...display, groups } };
  } catch (error) {
    if (error instanceof ContentRejection)
      return { kind: "opaque", reason: error.reason };
    throw error;
  }
}
