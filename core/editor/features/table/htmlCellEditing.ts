import type {
  HtmlContentElement,
  HtmlContentNode,
  HtmlTableContent,
} from "./htmlContent";
import { htmlTableCellAt } from "./htmlGrid";
import type { HtmlTableCell } from "./htmlSource";
import { htmlTextSegments } from "./htmlText";
import type { TableRange } from "./sourceModel";

interface HtmlCellEditingBlock {
  readonly kind: "paragraph" | "flow";
  readonly syntax: TableRange;
  readonly body: TableRange;
  readonly children: readonly HtmlContentNode[];
}
interface HtmlCellEditingTextPiece {
  readonly kind: "text" | "br";
  readonly from: number;
  readonly to: number;
  readonly start: number;
  readonly end: number;
  readonly linear: boolean;
}
interface HtmlCellEditingSeam {
  readonly kind: "seam";
  readonly from: number;
  readonly to: number;
  readonly start: number;
  readonly end: number;
  readonly linear: false;
  readonly left: number;
  readonly right: number;
  readonly markers: readonly HtmlContentNode[];
}
interface HtmlCellEditingSlot {
  readonly position: number;
  readonly index: number;
  readonly path: readonly HtmlContentElement[];
}
interface HtmlCellEditingMarker {
  readonly from: number;
  readonly to: number;
  readonly index: number;
  readonly nodes: readonly HtmlContentNode[];
}
export interface HtmlCellEditingModel {
  readonly cell: HtmlTableCell;
  readonly text: string;
  readonly blocks: readonly HtmlCellEditingBlock[];
  readonly pieces: readonly (HtmlCellEditingTextPiece | HtmlCellEditingSeam)[];
  readonly slots: readonly HtmlCellEditingSlot[];
  readonly markers: readonly HtmlCellEditingMarker[];
}

function hasText(node: HtmlContentNode): boolean {
  return node.kind === "text"
    ? node.value.length > 0
    : node.tag === "br" || node.children.some(hasText);
}

export function buildHtmlCellEditingModel(
  content: HtmlTableContent,
  row: number,
  column: number,
): HtmlCellEditingModel {
  const { grid } = content;
  const anchor = htmlTableCellAt(grid, row, column);
  const cell = content.groups[anchor.groupIndex].rows
    .find((item) => item.row === grid.table.rows[anchor.row])!
    .cells.find((item) => item.cell === anchor.cell)!;
  const blocks: HtmlCellEditingBlock[] = [];
  const pieces: (HtmlCellEditingTextPiece | HtmlCellEditingSeam)[] = [];
  const slots: HtmlCellEditingSlot[] = [];
  const markers: HtmlCellEditingMarker[] = [];
  let text = "";

  function visit(
    nodes: readonly HtmlContentNode[],
    path: readonly HtmlContentElement[],
  ): void {
    for (const node of nodes) {
      const start = text.length;
      if (node.kind === "text") {
        const raw = grid.table.source.sliceString(
          node.syntax.from,
          node.syntax.to,
        );
        for (const segment of htmlTextSegments(raw))
          pieces.push({
            ...segment,
            kind: "text",
            from: node.syntax.from + segment.from,
            to: node.syntax.from + segment.to,
            start: start + segment.start,
            end: start + segment.end,
          });
        text += node.value;
      } else if (node.tag === "br") {
        pieces.push({
          kind: "br",
          ...node.syntax,
          start,
          end: start + 1,
          linear: false,
        });
        text += "\n";
      } else {
        const ownPath = [...path, node];
        visit(node.children, ownPath);
        if (text.length === start) {
          slots.push(
            { position: node.syntax.from, index: start, path },
            { position: node.body.from, index: start, path: ownPath },
            { position: node.body.to, index: start, path: ownPath },
            { position: node.syntax.to, index: start, path },
          );
        }
      }
    }
  }

  let pendingMarkers: readonly HtmlContentNode[] = [];
  for (let index = 0; index < cell.children.length; ) {
    const node = cell.children[index];
    let block: HtmlCellEditingBlock;
    let nodes: readonly HtmlContentNode[];
    if (node.kind === "element" && node.tag === "p") {
      block = {
        kind: "paragraph",
        syntax: node.syntax,
        body: node.body,
        children: node.children,
      };
      nodes = [node];
      index++;
    } else {
      const first = index++;
      while (index < cell.children.length) {
        const next = cell.children[index];
        if (next.kind === "element" && next.tag === "p") break;
        index++;
      }
      nodes = cell.children.slice(first, index);
      const syntax = {
        from: nodes[0].syntax.from,
        to: nodes[nodes.length - 1].syntax.to,
      };
      if (!nodes.some(hasText)) {
        markers.push({ ...syntax, index: text.length, nodes });
        pendingMarkers = nodes;
        visit(nodes, []);
        continue;
      }
      block = { kind: "flow", syntax, body: syntax, children: nodes };
    }
    if (blocks.length) {
      pieces.push({
        kind: "seam",
        from: blocks[blocks.length - 1].body.to,
        to: block.body.from,
        start: text.length,
        end: text.length + 1,
        linear: false,
        left: blocks.length - 1,
        right: blocks.length,
        markers: pendingMarkers,
      });
      text += "\n";
    }
    pendingMarkers = [];
    blocks.push(block);
    visit(nodes, []);
  }
  if (!cell.children.length)
    slots.push({ position: cell.cell.body.from, index: 0, path: [] });
  return { cell: cell.cell, text, blocks, pieces, slots, markers };
}

export function htmlCellTextPosition(
  model: HtmlCellEditingModel,
  raw: number,
  association: -1 | 1,
): number {
  if (
    !Number.isInteger(raw) ||
    raw < model.cell.body.from ||
    raw > model.cell.body.to
  )
    throw new RangeError("Invalid HTML cell source position");
  let slotIndex: number | undefined;
  for (const slot of model.slots) {
    if (slot.position !== raw) continue;
    slotIndex =
      slotIndex === undefined
        ? slot.index
        : association < 0
          ? Math.min(slotIndex, slot.index)
          : Math.max(slotIndex, slot.index);
  }
  if (slotIndex !== undefined) return slotIndex;
  let left = 0;
  for (const piece of model.pieces) {
    if (raw < piece.from) return association < 0 ? left : piece.start;
    if (raw <= piece.to) {
      if (piece.linear) return piece.start + raw - piece.from;
      if (raw === piece.from) return piece.start;
      if (raw === piece.to) return piece.end;
      return association < 0 ? piece.start : piece.end;
    }
    left = piece.end;
  }
  return left;
}

export function htmlCellSourcePosition(
  model: HtmlCellEditingModel,
  index: number,
  association: -1 | 1,
): number {
  if (!Number.isInteger(index) || index < 0 || index > model.text.length)
    throw new RangeError("Invalid HTML cell text position");
  if (!model.pieces.length)
    return association < 0 ? model.cell.body.from : model.cell.body.to;
  let result = association < 0 ? Infinity : -Infinity;
  for (const piece of model.pieces) {
    if (index < piece.start || index > piece.end) continue;
    const candidate = piece.linear
      ? piece.from + index - piece.start
      : index === piece.start
        ? piece.from
        : index === piece.end
          ? piece.to
          : association < 0
            ? piece.from
            : piece.to;
    result =
      association < 0
        ? Math.min(result, candidate)
        : Math.max(result, candidate);
  }
  for (const slot of model.slots)
    if (slot.index === index)
      result =
        association < 0
          ? Math.min(result, slot.position)
          : Math.max(result, slot.position);
  return result;
}
