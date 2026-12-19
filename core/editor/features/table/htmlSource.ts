import { htmlLanguage } from "@codemirror/lang-html";
import type { Text } from "@codemirror/state";
import { IterMode, type SyntaxNode } from "@lezer/common";
import type { TableRange } from "./sourceModel";

export interface HtmlTableAttribute {
  readonly name: string;
  readonly syntax: TableRange;
  readonly valueSyntax: TableRange | null;
  readonly value: string | null;
}

interface HtmlTableElement {
  readonly syntax: TableRange;
  readonly openTag: TableRange;
  readonly closeTag: TableRange;
  readonly attributes: readonly HtmlTableAttribute[];
}

export interface HtmlTableCell extends HtmlTableElement {
  readonly role: "th" | "td";
  readonly body: TableRange;
  readonly rowSpan: number;
  readonly columnSpan: number;
}

export interface HtmlTableRow extends HtmlTableElement {
  readonly cells: readonly HtmlTableCell[];
}

export interface HtmlTableGroup {
  readonly kind: "thead" | "tbody" | "tfoot" | "implicit-body";
  readonly syntax: TableRange | null;
  readonly openTag: TableRange | null;
  readonly closeTag: TableRange | null;
  readonly attributes: readonly HtmlTableAttribute[];
  readonly rows: readonly HtmlTableRow[];
}

export interface HtmlTableSource extends HtmlTableElement {
  readonly source: Text;
  readonly continuationPrefix: string;
  readonly groups: readonly HtmlTableGroup[];
  readonly rows: readonly HtmlTableRow[];
}

export type HtmlTableRejection = "syntax" | "structure" | "span" | "capacity";
export type HtmlTableReadResult =
  | { readonly kind: "table"; readonly table: HtmlTableSource }
  | { readonly kind: "opaque"; readonly reason: HtmlTableRejection };

const whitespace = /^[ \t\r\n\f]*$/;
const voidTags = new Set(
  "area base br col embed hr img input link meta param source track wbr".split(
    " ",
  ),
);
const rawTextTags = new Set(
  "script style textarea title xmp iframe noembed noframes plaintext noscript".split(
    " ",
  ),
);
const lower = (value: string) =>
  value.replace(/[A-Z]/g, (c) => c.toLowerCase());

function children(node: SyntaxNode): SyntaxNode[] {
  const cursor = node.cursor(IterMode.IgnoreMounts);
  const result: SyntaxNode[] = [];
  if (cursor.firstChild())
    do {
      result.push(cursor.node);
    } while (cursor.nextSibling());
  return result;
}

interface ElementFacts {
  name: string;
  node: SyntaxNode;
  open: SyntaxNode;
  close: SyntaxNode | null;
  attributes: HtmlTableAttribute[];
  content: SyntaxNode[];
}

export function readHtmlTableSource(
  source: Text,
  range: TableRange,
  continuationPrefix = "",
): HtmlTableReadResult {
  if (
    !Number.isInteger(range.from) ||
    !Number.isInteger(range.to) ||
    range.from < 0 ||
    range.to < range.from ||
    range.to > source.length
  )
    throw new RangeError("Invalid HTML table source range");
  const original = source.sliceString(range.from, range.to);
  const raw = maskHtmlTablePrefixes(original, continuationPrefix);
  if (raw === null) return { kind: "opaque", reason: "structure" };
  const tree = htmlLanguage.parser.parse(raw);
  const slice = (node: TableRange) => raw.slice(node.from, node.to);
  const absolute = (node: TableRange): TableRange => ({
    from: range.from + node.from,
    to: range.from + node.to,
  });
  const opaque = (reason: HtmlTableRejection): HtmlTableReadResult => ({
    kind: "opaque",
    reason,
  });
  const facts = new Map<number, ElementFacts>();
  let tableCount = 0;
  const cursor = tree.cursor(IterMode.IgnoreMounts);
  do {
    const node = cursor.node;
    if (
      node.type.isError ||
      /^(?:MismatchedCloseTag|IncompleteTag|IncompleteCloseTag|ProcessingInst|DoctypeDecl)$/.test(
        node.name,
      )
    )
      return opaque("syntax");
    if (node.name === "Comment" && !/^<!--[\s\S]*-->$/.test(slice(node)))
      return opaque("syntax");
    if (node.name !== "Element") continue;
    const parts = children(node),
      open = parts[0];
    if (!open || !/^(?:OpenTag|SelfClosingTag)$/.test(open.name))
      return opaque("syntax");
    const tags = children(open),
      nameNode = tags.find((n) => n.name === "TagName");
    if (!nameNode || slice(tags[0]) !== "<") return opaque("syntax");
    const name = lower(slice(nameNode));
    if (name === "table" && ++tableCount > 1) return opaque("structure");
    if (rawTextTags.has(name)) return opaque("structure");
    const isVoid = voidTags.has(name);
    const close = parts.at(-1)?.name === "CloseTag" ? parts.at(-1)! : null;
    if (isVoid) {
      if (parts.length !== 1) return opaque("syntax");
    } else {
      if (open.name !== "OpenTag" || !close) return opaque("syntax");
      const closeParts = children(close);
      if (
        closeParts.length !== 3 ||
        slice(closeParts[0]) !== "</" ||
        closeParts[1].name !== "TagName" ||
        lower(slice(closeParts[1])) !== name ||
        slice(closeParts[2]) !== ">" ||
        !whitespace.test(raw.slice(closeParts[1].to, closeParts[2].from))
      )
        return opaque("syntax");
    }
    const end = tags.at(-1)!;
    if (!/^(?:>|\/>)$/.test(slice(end)) || (!isVoid && slice(end) !== ">"))
      return opaque("syntax");
    const attributes: HtmlTableAttribute[] = [];
    const names = new Set<string>();
    let previous = nameNode.to;
    for (const attr of tags.slice(2, -1)) {
      if (
        attr.name !== "Attribute" ||
        attr.from === previous ||
        !whitespace.test(raw.slice(previous, attr.from))
      )
        return opaque("syntax");
      const a = children(attr),
        an = a[0];
      if (
        !an ||
        an.name !== "AttributeName" ||
        !/^[A-Za-z_:][A-Za-z0-9_.:-]*$/.test(slice(an))
      )
        return opaque("syntax");
      const attrName = lower(slice(an));
      if (names.has(attrName)) return opaque("syntax");
      names.add(attrName);
      let value: string | null = null,
        valueSyntax: TableRange | null = null;
      if (a.length !== 1) {
        if (
          a.length !== 3 ||
          a[1].name !== "Is" ||
          slice(a[1]) !== "=" ||
          !whitespace.test(raw.slice(an.to, a[1].from)) ||
          !whitespace.test(raw.slice(a[1].to, a[2].from))
        )
          return opaque("syntax");
        const v = a[2],
          text = slice(v);
        if (v.name === "AttributeValue") {
          if (!/^["']/.test(text) || text.length < 2 || text.at(-1) !== text[0])
            return opaque("syntax");
          value = text.slice(1, -1);
          valueSyntax = absolute({ from: v.from + 1, to: v.to - 1 });
        } else {
          if (
            v.name !== "UnquotedAttributeValue" ||
            !/^[^ \t\r\n\f"'`=<>]+$/.test(text)
          )
            return opaque("syntax");
          value = text;
          valueSyntax = absolute(v);
        }
      }
      if (slice(attr) !== original.slice(attr.from, attr.to))
        return opaque("structure");
      attributes.push({
        name: attrName,
        syntax: absolute(attr),
        value,
        valueSyntax,
      });
      previous = attr.to;
    }
    if (!whitespace.test(raw.slice(previous, end.from)))
      return opaque("syntax");
    facts.set(node.from, {
      name,
      node,
      open,
      close,
      attributes,
      content: isVoid ? [] : parts.slice(1, -1),
    });
  } while (cursor.next());
  const structuralChildren = (nodes: SyntaxNode[]): ElementFacts[] | null => {
    const result: ElementFacts[] = [];
    for (const node of nodes) {
      if (node.name === "Text" && whitespace.test(slice(node))) continue;
      if (node.name !== "Element") return null;
      result.push(facts.get(node.from)!);
    }
    return result;
  };
  const roots = structuralChildren(children(tree.topNode));
  if (!roots || roots.length !== 1 || roots[0].name !== "table")
    return opaque("structure");
  const root = roots[0];
  const members = structuralChildren(root.content);
  if (!members || !members.length) return opaque("structure");
  const groups: HtmlTableGroup[] = [],
    rows: HtmlTableRow[] = [];
  let cellCount = 0,
    rejection: HtmlTableRejection | null = null;
  const element = (fact: ElementFacts): HtmlTableElement => ({
    syntax: absolute(fact.node),
    openTag: absolute(fact.open),
    closeTag: absolute(fact.close!),
    attributes: fact.attributes,
  });
  const readRows = (members: ElementFacts[]): HtmlTableRow[] | null => {
    const groupRows: HtmlTableRow[] = [];
    for (const row of members) {
      if (row.name !== "tr") return null;
      if (rows.length === 1000) {
        rejection = "capacity";
        return null;
      }
      const cells = structuralChildren(row.content);
      if (!cells || cells.some((c) => c.name !== "td" && c.name !== "th"))
        return null;
      const resultCells: HtmlTableCell[] = [];
      for (const cell of cells) {
        // Cell editing uses contiguous source offsets. Prefixes between
        // tags are positional whitespace, but prefixes inside a cell are not.
        if (continuationPrefix && slice(cell.node).includes("\n")) return null;
        const spans: number[] = [];
        for (const name of ["rowspan", "colspan"]) {
          const attr = cell.attributes.find((a) => a.name === name);
          if (!attr) {
            spans.push(1);
            continue;
          }
          if (
            attr.value === null ||
            !/^[0-9]+$/.test(attr.value) ||
            Number(attr.value) === 0
          ) {
            rejection = "span";
            return null;
          }
          const value = Number(attr.value);
          if (value > 1000) {
            rejection = "capacity";
            return null;
          }
          spans.push(value);
        }
        resultCells.push({
          ...element(cell),
          role: cell.name as "th" | "td",
          body: absolute({ from: cell.open.to, to: cell.close!.from }),
          rowSpan: spans[0],
          columnSpan: spans[1],
        });
        cellCount++;
      }
      const result = { ...element(row), cells: resultCells };
      groupRows.push(result);
      rows.push(result);
    }
    return groupRows;
  };
  if (members[0].name === "tr") {
    const implicit = readRows(members);
    if (!implicit) return opaque(rejection ?? "structure");
    groups.push({
      kind: "implicit-body",
      syntax: null,
      openTag: null,
      closeTag: null,
      attributes: [],
      rows: implicit,
    });
  } else {
    let seenHead = false,
      seenBody = false,
      seenFoot = false;
    for (const group of members) {
      if (group.name === "thead") {
        if (seenHead || seenBody || seenFoot) return opaque("structure");
        seenHead = true;
      } else if (group.name === "tbody") {
        if (seenFoot) return opaque("structure");
        seenBody = true;
      } else if (group.name === "tfoot") {
        if (seenFoot) return opaque("structure");
        seenFoot = true;
      } else return opaque("structure");
      const members = structuralChildren(group.content);
      if (!members) return opaque("structure");
      const groupRows = readRows(members);
      if (!groupRows) return opaque(rejection ?? "structure");
      groups.push({
        ...element(group),
        kind: group.name as "thead" | "tbody" | "tfoot",
        rows: groupRows,
      });
    }
  }
  if (!rows.length || !cellCount) return opaque("structure");
  return {
    kind: "table",
    table: { ...element(root), source, continuationPrefix, groups, rows },
  };
}

export function maskHtmlTablePrefixes(
  raw: string,
  prefix: string,
): string | null {
  if (!prefix) return raw;
  const [first, ...rest] = raw.split("\n");
  if (rest.some((line) => !line.startsWith(prefix))) return null;
  const spaces = " ".repeat(prefix.length);
  return [
    first,
    ...rest.map((line) => spaces + line.slice(prefix.length)),
  ].join("\n");
}

export function prefixHtmlTableReplacement(
  source: string,
  prefix: string,
): string {
  return prefix ? source.replaceAll("\n", `\n${prefix}`) : source;
}

export function htmlTableCellSource(
  table: HtmlTableSource,
  cell: HtmlTableCell,
): string {
  return table.source.sliceString(cell.body.from, cell.body.to);
}
