import { Text } from "@codemirror/state";
import { admitHtmlTableContent, type HtmlTableContent } from "./htmlContent";
import {
  planHtmlTableCellInput,
  type HtmlTableCellInputPlan,
} from "./htmlCellInput";
import {
  resolveHtmlCellInputEndpoints,
  encodeHtmlCellInputText,
  htmlCellBlockOwnsEndpoint,
} from "./htmlCellInputEndpoints";
import {
  buildHtmlCellEditingModel,
  htmlCellTextPosition,
} from "./htmlCellEditing";
import { readHtmlTableSource } from "./htmlSource";
import { buildHtmlTableGrid } from "./htmlGrid";
import type { ResourceContext } from "../../../preview/resourceResolver";

export interface HtmlTableCellInputRange {
  readonly from: number;
  readonly to: number;
  readonly start: number;
  readonly end: number;
  readonly fromAssociation: -1 | 1;
  readonly toAssociation: -1 | 1;
}
export type HtmlTableCellRangeInputPlan =
  | HtmlTableCellInputPlan
  | {
      readonly kind: "unsupported";
      readonly reason: "endpoint-ownership";
    };
export function planHtmlTableCellRangeInput(
  content: HtmlTableContent,
  resources: ResourceContext,
  row: number,
  column: number,
  range: HtmlTableCellInputRange,
  text: string,
): HtmlTableCellRangeInputPlan {
  const { from, to, start, end, fromAssociation, toAssociation } = range;
  const { cell, left, right } = resolveHtmlCellInputEndpoints(
    content,
    row,
    column,
    from,
    to,
  );
  const model = buildHtmlCellEditingModel(content, row, column);
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end > model.text.length ||
    start > end ||
    (fromAssociation !== -1 && fromAssociation !== 1) ||
    (toAssociation !== -1 && toAssociation !== 1) ||
    htmlCellTextPosition(model, from, fromAssociation) !== start ||
    htmlCellTextPosition(model, to, toAssociation) !== end
  )
    throw new RangeError("Invalid HTML cell input logical range");
  const seams = model.pieces.filter((piece) => piece.kind === "seam");
  const selected = seams.filter(
    (seam) => start <= seam.start && end >= seam.end,
  );
  if (!selected.length)
    return planHtmlTableCellInput(
      content,
      resources,
      row,
      column,
      from,
      to,
      text,
    );
  const first = selected[0].left,
    last = selected.at(-1)!.right;
  const leftBlock = model.blocks[first],
    rightBlock = model.blocks[last];
  if (
    from === to ||
    !htmlCellBlockOwnsEndpoint(leftBlock, left) ||
    !htmlCellBlockOwnsEndpoint(rightBlock, right)
  )
    return { kind: "unsupported", reason: "endpoint-ownership" };
  const { table } = content.grid,
    { source } = table;
  const slice = (from: number, to: number) => source.sliceString(from, to);
  const prefix =
    slice(leftBlock.body.from, left.text?.syntax.from ?? from) +
    encodeHtmlCellInputText(left.text?.value.slice(0, left.decoded) ?? "");
  const suffix =
    encodeHtmlCellInputText(right.text?.value.slice(right.decoded) ?? "") +
    slice(right.text?.syntax.to ?? to, rightBlock.body.to);
  const normalized = text.replace(/\r\n?/g, "\n");
  const encoded = encodeHtmlCellInputText(normalized);
  const inserted = left.path.some((node) => node.tag === "code")
    ? encoded
    : encoded.replace(/\n/g, "<br>");
  const close = left.path
    .filter((node) => node.tag !== "p")
    .reverse()
    .map((node) => slice(node.body.to, node.syntax.to))
    .join("");
  const open = right.path
    .filter((node) => node.tag !== "p")
    .map((node) => slice(node.syntax.from, node.body.from))
    .join("");
  const markers =
    selected.length === 1 &&
    start === selected[0].start &&
    end === selected[0].end
      ? selected[0].markers
          .map((node) => slice(node.syntax.from, node.syntax.to))
          .join("")
      : "";
  const blockStart = first === 0 ? 0 : seams[first - 1].end;
  const blockEnd =
    last === model.blocks.length - 1 ? model.text.length : seams[last].start;
  const empty =
    model.text.slice(blockStart, start) +
      normalized +
      model.text.slice(end, blockEnd) ===
    "";
  const wrapFlow =
    leftBlock.kind === "flow" &&
    ((rightBlock.kind === "paragraph" &&
      model.blocks[last + 1]?.kind === "flow") ||
      (empty && (first > 0 || last < model.blocks.length - 1)));
  const opener =
    leftBlock.kind === "paragraph"
      ? slice(leftBlock.syntax.from, leftBlock.body.from)
      : wrapFlow
        ? "<p>"
        : "";
  const closer =
    leftBlock.kind === "paragraph"
      ? rightBlock.kind === "paragraph"
        ? slice(rightBlock.body.to, rightBlock.syntax.to)
        : slice(leftBlock.body.to, leftBlock.syntax.to)
      : wrapFlow
        ? rightBlock.kind === "paragraph"
          ? slice(rightBlock.body.to, rightBlock.syntax.to)
          : "</p>"
        : "";
  const change = {
    from: leftBlock.syntax.from,
    to: rightBlock.syntax.to,
    insert:
      opener + prefix + inserted + close + markers + open + suffix + closer,
  };
  const offset =
    change.from -
    cell.cell.body.from +
    opener.length +
    prefix.length +
    inserted.length;
  const next = source.replace(
    change.from,
    change.to,
    Text.of(change.insert.split("\n")),
  );
  const read = readHtmlTableSource(
    next,
    {
      from: table.syntax.from,
      to: table.syntax.to + change.insert.length - (change.to - change.from),
    },
    table.continuationPrefix,
  );
  if (read.kind === "opaque") return { kind: "rejected", reason: read.reason };
  const built = buildHtmlTableGrid(read.table);
  if (built.kind === "opaque")
    return { kind: "rejected", reason: built.reason };
  const admitted = admitHtmlTableContent(built.grid, resources);
  if (admitted.kind === "opaque")
    return { kind: "rejected", reason: admitted.reason };
  const nextModel = buildHtmlCellEditingModel(admitted.content, row, column);
  if (
    nextModel.text !==
    model.text.slice(0, start) + normalized + model.text.slice(end)
  )
    return { kind: "rejected", reason: "content" };
  const position = nextModel.cell.body.from + offset;
  planHtmlTableCellInput(
    admitted.content,
    resources,
    row,
    column,
    position,
    position,
    "",
  );
  return { kind: "change", change, offset };
}
