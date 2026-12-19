import type { EditorState } from "@codemirror/state";
import {
  createLivePreviewDOM,
  createLivePreviewWidget,
  describeInlinePreview,
  inlineHtmlElementRanges,
} from "../../livePreview";
import { decodeString } from "micromark-util-decode-string";
import type { SyntaxNode } from "@lezer/common";
import {
  parseWikiLinks,
  wikiDisplayMap,
  wikiSourcePosition,
  wikiDisplayPosition,
  type WikiDisplayMap,
} from "../../../preview/wikiLinks";
import { tableContext } from "./context";
import { shorthandRangeAt } from "../../../markdown/shorthand";
import type {
  LivePreviewDependencies,
  LivePreviewDescriptor,
  LivePreviewRange,
} from "../../livePreview";

function cellRoot(state: EditorState, from: number): SyntaxNode {
  let root = tableContext(state)!.tree.resolveInner(from, 1);
  while (root.name !== "TableCell") root = root.parent!;
  return root;
}

export function describeTableCell(
  state: EditorState,
  table: number,
  row: number,
  column: number,
  selections: readonly LivePreviewRange[] = [],
  dependencies: LivePreviewDependencies = { imageUri: () => undefined },
  characterMode: "reveal" | "literal" = "reveal",
): LivePreviewDescriptor[] {
  const cell = tableContext(state)!.tables[table].rows[row].cells[column];
  if (!cell.body || cell.body.from === cell.body.to) return [];
  const root = cellRoot(state, cell.body.from);
  const { tree } = tableContext(state)!;
  const descriptors = describeInlinePreview(
    state,
    tree,
    root,
    selections,
    dependencies,
  );
  const active = (from: number, to: number) =>
    selections.some((range) =>
      range.from === range.to
        ? range.from >= from && range.from <= to
        : range.from < to && range.to > from,
    );
  for (const item of descriptors) {
    if (item.kind === "wiki") {
      const token = parseWikiLinks(
        state.doc.sliceString(item.from, item.to),
      )[0];
      item.map = wikiDisplayMap(
        state.doc.toString(),
        { ...token, from: item.from, to: item.to },
        { decodeEntities: true },
      );
    }
  }
  const covered = descriptors.filter(
    (item) => item.kind !== "style" && item.kind !== "hide",
  );
  const rawHtml = inlineHtmlElementRanges(root, state.doc.toString());
  const activeWiki = parseWikiLinks(state.doc.sliceString(root.from, root.to))
    .map((token) => ({
      from: root.from + token.from,
      to: root.from + token.to,
    }))
    .filter((token) => active(token.from, token.to));
  const padding = /[ \t]+$/.exec(state.doc.sliceString(root.from, root.to));
  if (padding)
    descriptors.push({
      kind: "hide",
      from: root.to - padding[0].length,
      to: root.to,
    });
  root.cursor().iterate((ref) => {
    const node = ref.node;
    if (covered.some((item) => item.from <= node.from && node.to <= item.to))
      return false;
    if (rawHtml.some((item) => item.from <= node.from && node.to <= item.to))
      return false;
    if (activeWiki.some((item) => item.from <= node.from && node.to <= item.to))
      return false;
    if (node.name === "HTMLTag") {
      if (
        /^<br[ \t]*\/?>$/i.test(state.doc.sliceString(node.from, node.to)) &&
        (characterMode === "literal" || !active(node.from, node.to))
      )
        descriptors.push({
          kind: "replace",
          from: node.from,
          to: node.to,
          text: "\n",
        });
      return false;
    }
    if (node.name === "Image") return false;
    if (
      (node.name === "Subscript" || node.name === "Superscript") &&
      shorthandRangeAt(state.doc, tree, node.from, node.to)
    )
      return false;
    if (node.name === "Autolink") {
      if (!active(node.from, node.to)) {
        descriptors.push(
          { kind: "hide", from: node.from, to: node.from + 1 },
          { kind: "hide", from: node.to - 1, to: node.to },
          {
            kind: "style",
            from: node.from + 1,
            to: node.to - 1,
            className: "paraflow-live-link",
          },
        );
      }
      return false;
    }
    if (node.name === "InlineCode") {
      if (characterMode === "reveal" && active(node.from, node.to))
        return false;
      const marks = node.getChildren("CodeMark");
      const from = marks[0].to,
        to = marks[marks.length - 1].from;
      const body = state.doc.sliceString(from, to);
      if (body.startsWith(" ") && body.endsWith(" ") && /[^ ]/.test(body)) {
        descriptors.push(
          { kind: "hide", from, to: from + 1 },
          { kind: "hide", from: to - 1, to },
        );
      }
      for (const match of body.matchAll(/\\\|/g))
        descriptors.push({
          kind: "replace",
          from: from + match.index,
          to: from + match.index + 2,
          text: "|",
        });
      return false;
    }
    if (
      (node.name === "Escape" || node.name === "Entity") &&
      (characterMode === "literal" || !active(node.from, node.to))
    ) {
      const source = state.doc.sliceString(node.from, node.to);
      const text = decodeString(source);
      if (text !== source)
        descriptors.push({
          kind: "replace",
          from: node.from,
          to: node.to,
          text,
        });
      return false;
    }
  });
  return descriptors.sort(
    (left, right) => left.from - right.from || left.to - right.to,
  );
}

export interface TableCellProjection {
  readonly dom: HTMLElement;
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

export function createTableCellProjection(
  document: Document,
  state: EditorState,
  table: number,
  row: number,
  column: number,
  selections: readonly LivePreviewRange[] = [],
  dependencies: LivePreviewDependencies = { imageUri: () => undefined },
  characterMode: "reveal" | "literal" = "reveal",
): TableCellProjection {
  const target = tableContext(state)!.tables[table].rows[row];
  const body = target.cells[column].body ?? {
    from: target.syntax.to,
    to: target.syntax.to,
  };
  const dom = document.createElement("span");
  dom.className = "paraflow-table-cell-content";
  const descriptors = describeTableCell(
    state,
    table,
    row,
    column,
    selections,
    dependencies,
    characterMode,
  );
  const styles = descriptors.filter((item) => item.kind === "style");
  const hidden = descriptors.filter((item) => item.kind === "hide");
  const replacements = descriptors.filter(
    (item) => item.kind !== "style" && item.kind !== "hide",
  );
  type Piece = {
    from: number;
    to: number;
    node: Node;
    kind: "text" | "replace" | "wiki" | "atom";
    map?: WikiDisplayMap;
  };
  const pieces: Piece[] = [];
  const mapped = new WeakMap<Node, Piece>();
  const widgets: { dom: HTMLElement; destroy(dom: HTMLElement): void }[] = [];
  const boundaries = [
    ...new Set([
      body.from,
      body.to,
      ...descriptors.flatMap((item) => [item.from, item.to]),
    ]),
  ].sort((a, b) => a - b);
  for (let index = 0; index < boundaries.length - 1; index++) {
    const from = boundaries[index];
    let to = boundaries[index + 1];
    if (hidden.some((item) => item.from <= from && from < item.to)) continue;
    const replacement = replacements.find((item) => item.from === from);
    let node: Node,
      element: HTMLElement | null = null;
    let kind: Piece["kind"] = "text";
    let map: WikiDisplayMap | undefined;
    if (replacement) {
      to = replacement.to;
      element = createLivePreviewDOM(document, replacement);
      if (replacement.kind === "replace" || replacement.kind === "wiki") {
        node = element.firstChild!;
        kind = replacement.kind;
        if (replacement.kind === "wiki") map = replacement.map;
      } else {
        node = element;
        kind = "atom";
      }
      const widget = createLivePreviewWidget(replacement);
      widgets.push({ dom: element, destroy: (value) => widget.destroy(value) });
      while (boundaries[index + 1] < to) index++;
    } else node = document.createTextNode(state.doc.sliceString(from, to));
    const classes = styles
      .filter((item) => item.from <= from && to <= item.to)
      .map((item) => item.className);
    if (classes.length) {
      const styled = document.createElement("span");
      styled.className = [...new Set(classes)].join(" ");
      styled.append(element ?? node);
      dom.append(styled);
    } else dom.append(element ?? node);
    const piece = { from, to, node, kind, map };
    pieces.push(piece);
    mapped.set(node, piece);
    if (element) mapped.set(element, piece);
  }

  // A terminal pre-wrap LF needs a following line box for the caret.
  const last = pieces.at(-1);
  const terminalBreak =
    last?.kind === "replace" && last.node.textContent === "\n"
      ? { line: document.createElement("br"), source: last.to }
      : null;
  if (terminalBreak) {
    const { line, source } = terminalBreak;
    dom.append(line);
    mapped.set(line, { from: source, to: source, node: line, kind: "atom" });
  }

  const edge = (piece: Piece, end: boolean): { node: Node; offset: number } => {
    if (piece.kind === "atom") {
      const parent = piece.node.parentNode!;
      return {
        node: parent,
        offset:
          Array.prototype.indexOf.call(parent.childNodes, piece.node) +
          Number(end),
      };
    }
    return {
      node: piece.node,
      offset: end ? piece.node.textContent!.length : 0,
    };
  };
  const descendant = (node: Node, end: boolean): Piece | null => {
    const direct = mapped.get(node);
    if (direct) return direct;
    const children = Array.from(node.childNodes);
    if (end) children.reverse();
    for (const child of children) {
      const found = descendant(child!, end);
      if (found) return found;
    }
    return null;
  };
  const sourcePosition = (
    node: Node,
    offset: number,
    association: -1 | 1,
  ): number | null => {
    if (!dom.contains(node)) return null;
    for (
      let parent: Node | null = node;
      parent && parent !== dom;
      parent = parent.parentNode
    ) {
      const piece = mapped.get(parent);
      if (!piece) continue;
      if (piece.kind === "text") return piece.from + offset;
      if (piece.kind === "wiki" && node === piece.node)
        return wikiSourcePosition(piece.map!, offset, association);
      if (piece.kind === "atom") return association < 0 ? piece.from : piece.to;
      const length =
        node === piece.node
          ? piece.node.textContent!.length
          : node.childNodes.length;
      return offset === 0
        ? piece.from
        : offset === length
          ? piece.to
          : association < 0
            ? piece.from
            : piece.to;
    }
    const before =
      offset > 0 ? descendant(node.childNodes[offset - 1], true) : null;
    const after =
      offset < node.childNodes.length
        ? descendant(node.childNodes[offset], false)
        : null;
    return association < 0
      ? (before?.to ?? after?.from ?? body.from)
      : (after?.from ?? before?.to ?? body.from);
  };
  return {
    dom,
    sourcePosition,
    domPosition(source, association) {
      if (terminalBreak && source === terminalBreak.source)
        return { node: dom, offset: dom.childNodes.length - 1 };
      const inside = pieces.find(
        (piece) => piece.from < source && source < piece.to,
      );
      if (inside?.kind === "wiki")
        return {
          node: inside.node,
          offset: wikiDisplayPosition(inside.map!, source, association),
        };
      if (inside)
        return inside.kind === "text"
          ? { node: inside.node, offset: source - inside.from }
          : edge(inside, association > 0);
      const before = pieces.findLast((piece) => piece.to <= source);
      const after = pieces.find((piece) => piece.from >= source);
      const target = association < 0 ? (before ?? after) : (after ?? before);
      return target
        ? edge(target, target === before)
        : { node: dom, offset: 0 };
    },
    destroy() {
      for (const widget of widgets) widget.destroy(widget.dom);
      dom.replaceChildren();
    },
  };
}
