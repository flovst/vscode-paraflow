import { isolateHistory } from "@codemirror/commands";
import { ensureSyntaxTree } from "@codemirror/language";
import {
  EditorSelection,
  Prec,
  type EditorState,
  type Text,
} from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { ownsEditorInputTarget } from "../interaction/exactPaste";
import { setHistorySelection } from "../interaction/historySelection";
import {
  documentFrontmatter,
  markdownMathModel,
  type MarkdownNode,
  type MarkdownTree,
} from "../markdownContext";
import { calloutForQuote, calloutSourceIndex } from "./callout/sourceModel";
import { codeModelInTree } from "./codeBlock/context";
import { htmlTableContext } from "./table/htmlContext";

interface Range {
  readonly from: number;
  readonly to: number;
}

type Direction = -1 | 1;

function contains(outer: Range, inner: Range): boolean {
  return outer.from <= inner.from && inner.to <= outer.to;
}

function physicalRange(doc: Text, range: Range, minimum: number): Range {
  return {
    from: Math.max(minimum, doc.lineAt(range.from).from),
    to: doc.lineAt(range.to).to,
  };
}

function moveAmong(
  siblings: readonly Range[],
  selection: Range,
  direction: Direction,
): { moving: Range; neighbor: Range } | null {
  const first = siblings.findIndex(
    (range) => range.from <= selection.from && selection.from <= range.to,
  );
  const last = siblings.findIndex(
    (range) => range.from <= selection.to && selection.to <= range.to,
  );
  if (first < 0 || last < first) return null;
  const neighbor = siblings[direction < 0 ? first - 1 : last + 1];
  return neighbor
    ? {
        moving: { from: siblings[first].from, to: siblings[last].to },
        neighbor,
      }
    : null;
}

function moveInContainer(
  doc: Text,
  tree: MarkdownTree,
  parent: MarkdownNode,
  selection: Range,
  direction: Direction,
  minimum: number,
): ReturnType<typeof moveAmong> {
  if (parent.name === "Blockquote") {
    const callout = calloutForQuote(calloutSourceIndex(doc, tree), parent.from);
    if (callout) minimum = callout.headerLine.to + 1;
  }

  const blocks: { range: Range; node: MarkdownNode }[] = [];
  for (let child = parent.firstChild; child; child = child.nextSibling) {
    if (child.name === "QuoteMark" || child.name === "ListMark") continue;
    if (child.to <= minimum) continue;
    const range = physicalRange(doc, child, minimum);
    // Inline structural tokens can share a physical line with their block.
    if (blocks.length && blocks.at(-1)!.range.to >= range.from) continue;
    blocks.push({ range, node: child });
  }

  const current = blocks.find(({ range }) => contains(range, selection));
  if (current?.node.name === "Blockquote") {
    return moveInContainer(
      doc,
      tree,
      current.node,
      selection,
      direction,
      current.range.from,
    );
  }
  const isList =
    current && /^(?:BulletList|OrderedList)$/.test(current.node.name);
  if (current && (isList || current.node.name === "ListItem")) {
    const items: { range: Range; node: MarkdownNode }[] = [];
    if (isList) {
      for (let item = current.node.firstChild; item; item = item.nextSibling) {
        if (item.name === "ListItem")
          items.push({
            range: physicalRange(doc, item, current.range.from),
            node: item,
          });
      }
    }
    const item = isList
      ? items.find(({ range }) => contains(range, selection))
      : current;
    for (let child = item?.node.firstChild; child; child = child.nextSibling) {
      if (!/^(?:BulletList|OrderedList|Blockquote)$/.test(child.name)) continue;
      const range = physicalRange(doc, child, item!.range.from);
      if (child.from <= selection.from && contains(range, selection))
        return moveInContainer(
          doc,
          tree,
          child,
          selection,
          direction,
          range.from,
        );
    }
    const siblingMove = moveAmong(
      items.map(({ range }) => range),
      selection,
      direction,
    );
    if (siblingMove) return siblingMove;
  }
  return moveAmong(
    blocks.map(({ range }) => range),
    selection,
    direction,
  );
}

function movement(state: EditorState, selection: Range, direction: Direction) {
  const { doc } = state;
  const tree = ensureSyntaxTree(state, doc.length, 50);
  if (!tree) return null;
  const metadata = documentFrontmatter(doc);
  const bodyStart = metadata ? metadata.to + 1 : 0;
  if (selection.from < bodyStart) return null;

  for (
    let node: MarkdownNode | null = tree.resolveInner(selection.from, 1);
    node;
    node = node.parent
  ) {
    if (node.name === "Table" && contains(node, selection)) return null;
  }
  if (
    htmlTableContext(state)?.tables.some(({ table }) =>
      contains(table.syntax, selection),
    )
  )
    return null;

  const code = codeModelInTree(state, tree).blocks.find((block) =>
    contains(block.syntax, selection),
  );
  if (code && !contains(selection, code.syntax))
    return moveAmong(
      code.rows.map((row) => row.line),
      selection,
      direction,
    );
  const math = markdownMathModel(state, tree).expressions.find(
    (expression) =>
      expression.display && contains(expression.syntax, selection),
  );
  if (math && !contains(selection, math.syntax))
    return moveAmong(
      math.rows.map((row) => row.line),
      selection,
      direction,
    );

  return moveInContainer(
    doc,
    tree,
    tree.topNode,
    selection,
    direction,
    bodyStart,
  );
}

export const blockMove = Prec.highest(
  EditorView.domEventHandlers({
    keydown(rawEvent, view) {
      const event = rawEvent as KeyboardEvent;
      if (
        !event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        (event.key !== "ArrowUp" && event.key !== "ArrowDown") ||
        !ownsEditorInputTarget(view, event.target)
      )
        return false;
      const { state } = view;
      if (
        state.readOnly ||
        event.isComposing ||
        view.compositionStarted ||
        view.composing ||
        state.selection.ranges.length !== 1
      )
        return true;

      const selection = state.selection.main;
      // A range ending at the next line start excludes that line.
      const to =
        !selection.empty && state.doc.lineAt(selection.to).from === selection.to
          ? selection.to - 1
          : selection.to;
      const direction = event.key === "ArrowUp" ? -1 : 1;
      const move = movement(state, { from: selection.from, to }, direction);
      if (!move) return true;

      const { moving, neighbor } = move;
      const [left, right] =
        direction < 0 ? [neighbor, moving] : [moving, neighbor];
      const separator = state.sliceDoc(left.to, right.from);
      const insert =
        state.sliceDoc(right.from, right.to) +
        separator +
        state.sliceDoc(left.from, left.to);
      const offset =
        direction < 0 ? left.from - right.from : right.to - left.to;
      const position = (at: number) => Math.min(state.doc.length, at + offset);
      const after = EditorSelection.create([
        EditorSelection.range(
          position(selection.anchor),
          position(selection.head),
          selection.goalColumn,
          selection.bidiLevel ?? undefined,
          selection.assoc,
        ),
      ]);
      view.dispatch({
        changes: { from: left.from, to: right.to, insert },
        selection: after,
        effects: setHistorySelection.of(after),
        userEvent: "move.block",
        scrollIntoView: true,
        annotations: isolateHistory.of("full"),
      });
      return true;
    },
  }),
);
