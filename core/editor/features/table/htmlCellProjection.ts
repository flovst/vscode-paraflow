import type { EditorState } from "@codemirror/state";
import { htmlTextSegments } from "./htmlText";
import { htmlTableContext } from "./htmlContext";
import { htmlTableCellAt } from "./htmlGrid";
import type {
  HtmlContentElement,
  HtmlContentNode,
  HtmlTableCellContent,
} from "./htmlContent";
import type { TableRange } from "./sourceModel";
import {
  htmlCellTextPosition,
  type HtmlCellEditingModel,
} from "./htmlCellEditing";

interface Piece {
  readonly from: number;
  readonly to: number;
  readonly node: Node;
  readonly start: number;
  readonly end: number;
  readonly linear: boolean;
}
interface Subtree {
  readonly first: Piece;
  readonly last: Piece;
  readonly text?: readonly Piece[];
  readonly atom?: Piece;
}

const attributes: Readonly<Record<string, string>> = {
  title: "title",
  lang: "lang",
  dir: "dir",
  scope: "scope",
  abbr: "abbr",
};

export interface HtmlProjectionLink {
  readonly from: number;
  readonly to: number;
  readonly target: NonNullable<HtmlContentElement["target"]>;
}

export interface HtmlTableCellProjection {
  linkAt(node: Node): HtmlProjectionLink | null;
  readonly dom: HTMLElement;
  textPosition(
    model: HtmlCellEditingModel,
    node: Node,
    offset: number,
    association: -1 | 1,
  ): number | null;
  sourcePosition(
    node: Node,
    offset: number,
    association: -1 | 1,
  ): number | null;
  domPosition(
    source: number,
    association: -1 | 1,
  ): { node: Node; offset: number };
  destroy(): void;
}

export function createHtmlTableCellProjection(
  document: Document,
  state: EditorState,
  table: number,
  row: number,
  column: number,
): HtmlTableCellProjection | null {
  const context = htmlTableContext(state);
  if (!context) return null;
  const source = context.source;
  if (!Number.isInteger(table) || table < 0 || table >= context.tables.length)
    throw new RangeError("Invalid HTML table index");
  const entry = context.tables[table];
  if (entry.kind === "opaque") return null;
  const { content } = entry;
  const anchor = htmlTableCellAt(content.grid, row, column);
  const group = content.groups[anchor.groupIndex];
  const rowContent = group.rows.find(
    (item) => item.row === content.grid.table.rows[anchor.row],
  )!;
  const cell = rowContent.cells.find((item) => item.cell === anchor.cell)!;
  const body = cell.cell.body;
  const dom = document.createElement("div");
  dom.className = "paraflow-table-cell-content";
  dom.style.whiteSpace = "pre-wrap";
  // The projection baseline must not override authored inherited whitespace.
  for (const presentation of [content, group, rowContent, cell])
    for (const style of presentation.styles)
      if (style.property === "white-space")
        dom.style.setProperty(style.property, style.value);

  let subtrees = new WeakMap<Node, Subtree>();
  const pieces: Piece[] = [];
  let destroyed = false;

  function text(parent: HTMLElement, range: TableRange, value: string): void {
    const node = document.createTextNode(value);
    parent.appendChild(node);
    const raw = source.sliceString(range.from, range.to);
    const mapped: Piece[] = [];
    for (const segment of htmlTextSegments(raw)) {
      const next: Piece = {
        ...segment,
        from: range.from + segment.from,
        to: range.from + segment.to,
        node,
      };
      pieces.push(next);
      mapped.push(next);
    }
    subtrees.set(node, {
      first: mapped[0],
      last: mapped[mapped.length - 1],
      text: mapped,
    });
  }

  const links = new WeakMap<Node, HtmlProjectionLink>();

  function presentation(
    element: HTMLElement,
    value: Pick<HtmlTableCellContent, "attributes" | "styles">,
  ): void {
    for (const attribute of value.attributes)
      if (attribute.name !== "href")
        element.setAttribute(attributes[attribute.name], attribute.value);
    for (const style of value.styles)
      element.style.setProperty(style.property, style.value);
  }

  function children(
    parent: HTMLElement,
    nodes: readonly HtmlContentNode[],
    range: TableRange,
  ): void {
    const first = pieces.length;
    for (const node of nodes) {
      if (node.kind === "text") {
        text(parent, node.syntax, node.value);
        continue;
      }
      const element = document.createElement(node.tag);
      if (node.tag === "code")
        element.classList.add("paraflow-live-inline-code");
      if (node.tag === "a" && node.target) {
        links.set(element, { ...node.syntax, target: node.target });
        element.classList.add("paraflow-live-link");
      }
      presentation(element, node);
      const index = parent.childNodes.length;
      parent.appendChild(element);
      if (node.tag === "br") {
        const piece: Piece = {
          ...node.syntax,
          node: parent,
          start: index,
          end: index + 1,
          linear: false,
        };
        pieces.push(piece);
        subtrees.set(element, { first: piece, last: piece, atom: piece });
      } else children(element, node.children, node.body);
    }
    if (pieces.length === first)
      text(parent, { from: range.from, to: range.from }, "");
    subtrees.set(parent, {
      first: pieces[first],
      last: pieces[pieces.length - 1],
    });
  }

  presentation(dom, cell);
  children(dom, cell.children, body);
  const last = pieces.at(-1)!;
  if (last.node.childNodes[last.start]?.nodeName === "BR") {
    // Gecko needs a line box after the final authored break.
    const line = document.createElement("br");
    last.node.appendChild(line);
    const endpoint = { ...last, from: last.to, start: last.end };
    subtrees.set(line, { first: endpoint, last: endpoint, atom: endpoint });
  }

  function point(piece: Piece, source: number, association: -1 | 1) {
    const offset = piece.linear
      ? piece.start + source - piece.from
      : source === piece.from
        ? piece.start
        : source === piece.to
          ? piece.end
          : association < 0
            ? piece.start
            : piece.end;
    return { node: piece.node, offset };
  }

  function sourcePosition(
    node: Node,
    offset: number,
    association: -1 | 1,
  ): number | null {
    if (destroyed || !dom.contains(node)) return null;
    const subtree = subtrees.get(node);
    if (!subtree) return null;
    const length = subtree.text
      ? node.nodeValue!.length
      : node.childNodes.length;
    if (!Number.isInteger(offset) || offset < 0 || offset > length)
      throw new RangeError("Invalid HTML projection DOM offset");
    if (subtree.atom)
      return association < 0 ? subtree.atom.from : subtree.atom.to;
    if (subtree.text) {
      const matches = subtree.text.filter(
        (piece) => piece.start <= offset && piece.end >= offset,
      );
      const piece = association < 0 ? matches[0] : matches[matches.length - 1];
      return piece.linear
        ? piece.from + offset - piece.start
        : offset === piece.start
          ? piece.from
          : offset === piece.end
            ? piece.to
            : association < 0
              ? piece.from
              : piece.to;
    }
    const before =
      offset > 0 ? subtrees.get(node.childNodes[offset - 1])!.last : undefined;
    const after =
      offset < length
        ? subtrees.get(node.childNodes[offset])!.first
        : undefined;
    if ((association < 0 && before) || !after) return before!.to;
    return after.from;
  }

  return {
    dom,
    linkAt(node) {
      if (destroyed || !dom.contains(node)) return null;
      for (
        let current: Node | null = node;
        current && current !== dom;
        current = current.parentNode
      ) {
        const link = links.get(current);
        if (link) return link;
      }
      return null;
    },
    textPosition(model, node, offset, association) {
      if (destroyed || !dom.contains(node)) return null;
      const subtree = subtrees.get(node);
      if (!subtree) return null;
      if (subtree.text) {
        if (
          !Number.isInteger(offset) ||
          offset < 0 ||
          offset > node.nodeValue!.length
        )
          throw new RangeError("Invalid HTML projection DOM offset");
        const matches = subtree.text.filter(
          (piece) => piece.start <= offset && piece.end >= offset,
        );
        const piece =
          association < 0 ? matches[0] : matches[matches.length - 1];
        if (piece.from !== piece.to) {
          const logical = model.pieces.find(
            (item) =>
              item.kind === "text" &&
              item.from === piece.from &&
              item.to === piece.to,
          )!;
          return logical.start + offset - piece.start;
        }
      }
      return htmlCellTextPosition(
        model,
        sourcePosition(node, offset, association)!,
        association,
      );
    },
    sourcePosition,
    domPosition(source, association) {
      if (destroyed) throw Error("EDITOR_HTML_PROJECTION_DESTROYED");
      if (!Number.isInteger(source) || source < body.from || source > body.to)
        throw new RangeError("Invalid HTML projection source offset");
      let low = 0,
        high = pieces.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (pieces[middle].to < source) low = middle + 1;
        else high = middle;
      }
      const first = low;
      high = pieces.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (pieces[middle].from <= source) low = middle + 1;
        else high = middle;
      }
      if (first < low)
        return point(
          pieces[association < 0 ? first : low - 1],
          source,
          association,
        );
      const before = pieces[first - 1],
        after = pieces[first];
      if ((association < 0 && before) || !after)
        return { node: before.node, offset: before.end };
      return { node: after.node, offset: after.start };
    },
    destroy() {
      destroyed = true;
      dom.replaceChildren();
      pieces.length = 0;
      subtrees = new WeakMap();
    },
  };
}
