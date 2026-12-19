import type { HtmlTableContent } from "./htmlContent";
import {
  htmlCellSelectionCuts,
  type HtmlCellSelectionEndpoint,
} from "./htmlCellSelection";
import {
  buildHtmlCellEditingModel,
  htmlCellSourcePosition,
  htmlCellTextPosition,
} from "./htmlCellEditing";
import {
  htmlCellBlockOwnsEndpoint,
  resolveHtmlCellInputEndpoints,
} from "./htmlCellInputEndpoints";
import type { HtmlTableCellInputRange } from "./htmlCellRangeInput";

export type HtmlCellDeletionIntent =
  | { readonly kind: "none" }
  | { readonly kind: "range"; readonly range: HtmlTableCellInputRange }
  | { readonly kind: "join"; readonly seamIndex: number }
  | { readonly kind: "unsupported"; readonly reason: "endpoint-ownership" };

export function resolveHtmlCellDeletion(
  content: HtmlTableContent,
  row: number,
  column: number,
  caret: HtmlCellSelectionEndpoint,
  direction: -1 | 1,
  granularity: "grapheme" | "word",
): HtmlCellDeletionIntent {
  const model = buildHtmlCellEditingModel(content, row, column);
  const cuts = htmlCellSelectionCuts(model);
  const cut = cuts.indexOf(caret.index);
  if (
    (direction !== -1 && direction !== 1) ||
    (granularity !== "grapheme" && granularity !== "word") ||
    (caret.association !== -1 && caret.association !== 1) ||
    cut < 0 ||
    htmlCellTextPosition(model, caret.raw, caret.association) !== caret.index
  )
    throw new RangeError("Invalid stabilized HTML cell deletion caret");
  const { left: endpoint } = resolveHtmlCellInputEndpoints(
    content,
    row,
    column,
    caret.raw,
    caret.raw,
  );
  if (direction < 0 ? caret.index === 0 : caret.index === model.text.length)
    return { kind: "none" };

  const structures = model.pieces.filter((piece) => piece.kind !== "text");
  const adjacent = structures.find((piece) =>
    direction < 0 ? piece.end === caret.index : piece.start === caret.index,
  );
  if (adjacent?.kind === "seam") {
    const block = model.blocks[direction < 0 ? adjacent.right : adjacent.left];
    if (!htmlCellBlockOwnsEndpoint(block, endpoint))
      return { kind: "unsupported", reason: "endpoint-ownership" };
    return {
      kind: "join",
      seamIndex: structures
        .filter((piece) => piece.kind === "seam")
        .indexOf(adjacent),
    };
  }

  let index = cuts[cut + direction];
  if (granularity === "word" && !adjacent) {
    const start =
      structures.findLast((piece) => piece.end <= caret.index)?.end ?? 0;
    const end =
      structures.find((piece) => piece.start >= caret.index)?.start ??
      model.text.length;
    const segments = [
      ...new Intl.Segmenter(undefined, { granularity: "word" }).segment(
        model.text.slice(start, end),
      ),
    ];
    const candidates =
      direction < 0
        ? segments
            .filter((segment) => start + segment.index < caret.index)
            .reverse()
        : segments.filter(
            (segment) =>
              start + segment.index + segment.segment.length > caret.index,
          );
    const target =
      candidates.find((segment) => segment.segment.trim() !== "") ??
      candidates.at(-1)!;
    const boundary =
      start + target.index + (direction < 0 ? 0 : target.segment.length);
    index =
      direction < 0
        ? cuts.findLast((value) => value <= boundary)!
        : cuts.find((value) => value >= boundary)!;
  }
  const moving: HtmlCellSelectionEndpoint = {
    raw: htmlCellSourcePosition(model, index, direction),
    index,
    association: direction,
  };
  const from = direction < 0 ? moving : caret;
  const to = direction < 0 ? caret : moving;
  return {
    kind: "range",
    range: {
      from: from.raw,
      to: to.raw,
      start: from.index,
      end: to.index,
      fromAssociation: from.association,
      toAssociation: to.association,
    },
  };
}
