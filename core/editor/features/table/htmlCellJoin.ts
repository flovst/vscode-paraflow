import { Text } from "@codemirror/state";
import { admitHtmlTableContent, type HtmlTableContent } from "./htmlContent";
import { buildHtmlCellEditingModel } from "./htmlCellEditing";
import {
  planHtmlTableCellInput,
  type HtmlTableCellInputPlan,
} from "./htmlCellInput";
import { readHtmlTableSource } from "./htmlSource";
import { buildHtmlTableGrid } from "./htmlGrid";
import type { ResourceContext } from "../../../preview/resourceResolver";

export function planHtmlTableCellJoin(
  content: HtmlTableContent,
  resources: ResourceContext,
  row: number,
  column: number,
  seamIndex: number,
): HtmlTableCellInputPlan {
  const model = buildHtmlCellEditingModel(content, row, column);
  const seams = model.pieces.filter((piece) => piece.kind === "seam");
  if (
    !Number.isInteger(seamIndex) ||
    seamIndex < 0 ||
    seamIndex >= seams.length
  )
    throw new RangeError("Invalid HTML cell seam index");
  const seam = seams[seamIndex];
  const left = model.blocks[seam.left],
    right = model.blocks[seam.right];
  const { table } = content.grid,
    { source } = table;
  const slice = (from: number, to: number) => source.sliceString(from, to);
  const markers = slice(left.syntax.to, right.syntax.from);
  let leftBody = slice(left.body.from, left.body.to);
  let rightBody = slice(right.body.from, right.body.to);
  const last = left.children.at(-1),
    first = right.children[0];
  if (!markers && last?.kind === "text" && first?.kind === "text") {
    // Only these direct runs become lexically adjacent after removing wrappers.
    const encode = (text: string) =>
      text.replace(
        /[&<>\r]/g,
        (character) =>
          ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\r": "&#13;" })[
            character
          ]!,
      );
    leftBody = slice(left.body.from, last.syntax.from) + encode(last.value);
    rightBody = encode(first.value) + slice(first.syntax.to, right.body.to);
  }
  const wrapFlow =
    left.kind === "flow" && model.blocks[seam.right + 1]?.kind === "flow";
  const opener =
    left.kind === "paragraph"
      ? slice(left.syntax.from, left.body.from)
      : wrapFlow
        ? "<p>"
        : "";
  const closer =
    right.kind === "paragraph"
      ? left.kind === "paragraph" || wrapFlow
        ? slice(right.body.to, right.syntax.to)
        : ""
      : slice(left.body.to, left.syntax.to);
  const change = {
    from: left.syntax.from,
    to: right.syntax.to,
    insert: opener + leftBody + markers + rightBody + closer,
  };
  const offset =
    change.from - model.cell.body.from + opener.length + leftBody.length;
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
    model.text.slice(0, seam.start) + model.text.slice(seam.end)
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
