import {
  htmlCellSourcePosition,
  htmlCellTextPosition,
  type HtmlCellEditingModel,
} from "./htmlCellEditing";

export interface HtmlCellSelectionEndpoint {
  readonly raw: number;
  readonly index: number;
  readonly association: -1 | 1;
}

export interface HtmlCellSelection {
  readonly anchor: HtmlCellSelectionEndpoint;
  readonly head: HtmlCellSelectionEndpoint;
  readonly collapsed: boolean;
}

const modelCuts = new WeakMap<HtmlCellEditingModel, readonly number[]>();

export function htmlCellSelectionCuts(
  model: HtmlCellEditingModel,
): readonly number[] {
  const cached = modelCuts.get(model);
  if (cached) return cached;
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const boundaries = new Set<number>([0, model.text.length]);
  let start = 0;
  function text(end: number): void {
    for (const segment of segmenter.segment(model.text.slice(start, end)))
      boundaries.add(start + segment.index);
    boundaries.add(end);
  }
  for (const piece of model.pieces) {
    if (piece.kind === "text") continue;
    text(piece.start);
    boundaries.add(piece.end);
    start = piece.end;
  }
  text(model.text.length);
  const atoms = model.pieces.filter((piece) => !piece.linear);
  let atom = 0;
  const cuts = [...boundaries]
    .sort((a, b) => a - b)
    .filter((cut) => {
      while (atom < atoms.length && atoms[atom].end <= cut) atom++;
      return atom === atoms.length || cut <= atoms[atom].start;
    });
  modelCuts.set(model, cuts);
  return cuts;
}

function validateEndpoint(
  model: HtmlCellEditingModel,
  endpoint: HtmlCellSelectionEndpoint,
): void {
  if (
    !Number.isInteger(endpoint.raw) ||
    endpoint.raw < model.cell.body.from ||
    endpoint.raw > model.cell.body.to ||
    !Number.isInteger(endpoint.index) ||
    endpoint.index < 0 ||
    endpoint.index > model.text.length ||
    (endpoint.association !== -1 && endpoint.association !== 1)
  )
    throw new RangeError("Invalid HTML cell selection endpoint");
}

export function stabilizeHtmlCellSelection(
  model: HtmlCellEditingModel,
  selection: HtmlCellSelection,
): { selection: HtmlCellSelection; changed: boolean } {
  validateEndpoint(model, selection.anchor);
  validateEndpoint(model, selection.head);
  if (
    selection.collapsed &&
    (selection.anchor.raw !== selection.head.raw ||
      selection.anchor.index !== selection.head.index)
  )
    throw new RangeError("Invalid HTML cell collapsed selection");
  const cuts = htmlCellSelectionCuts(model);
  function stabilize(
    endpoint: HtmlCellSelectionEndpoint,
    direction: -1 | 1,
  ): HtmlCellSelectionEndpoint {
    let low = 0,
      high = cuts.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (cuts[middle] < endpoint.index) low = middle + 1;
      else high = middle;
    }
    if (cuts[low] === endpoint.index) return endpoint;
    const index = cuts[direction < 0 ? low - 1 : low];
    return {
      raw: htmlCellSourcePosition(model, index, direction),
      index,
      association: direction,
    };
  }
  let anchor: HtmlCellSelectionEndpoint, head: HtmlCellSelectionEndpoint;
  if (selection.collapsed) {
    head = stabilize(selection.head, selection.head.association);
    anchor = head === selection.head ? selection.anchor : head;
  } else {
    const forward =
      selection.anchor.index < selection.head.index ||
      (selection.anchor.index === selection.head.index &&
        selection.anchor.raw <= selection.head.raw);
    anchor = stabilize(selection.anchor, forward ? -1 : 1);
    head = stabilize(selection.head, forward ? 1 : -1);
  }
  for (const endpoint of [anchor, head])
    if (
      htmlCellTextPosition(model, endpoint.raw, endpoint.association) !==
      endpoint.index
    )
      throw new RangeError("HTML cell selection source/text mismatch");
  const changed = anchor !== selection.anchor || head !== selection.head;
  return {
    selection: changed
      ? { anchor, head, collapsed: selection.collapsed }
      : selection,
    changed,
  };
}
