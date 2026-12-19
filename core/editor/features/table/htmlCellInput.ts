import { Text } from "@codemirror/state";
import {
  admitHtmlTableContent,
  type HtmlTableContent,
  type HtmlTableContentRejection,
} from "./htmlContent";
import { readHtmlTableSource, type HtmlTableRejection } from "./htmlSource";
import { buildHtmlTableGrid } from "./htmlGrid";
import {
  resolveHtmlCellInputEndpoints,
  encodeHtmlCellInputText,
} from "./htmlCellInputEndpoints";
import type { TableSourceChange } from "./operations";
import type { ResourceContext } from "../../../preview/resourceResolver";

export type HtmlTableCellInputPlan =
  | {
      readonly kind: "change";
      readonly change: TableSourceChange;
      readonly offset: number;
    }
  | { readonly kind: "noop"; readonly offset: number }
  | {
      readonly kind: "rejected";
      readonly reason: HtmlTableRejection | HtmlTableContentRejection | "grid";
    };

export function planHtmlTableCellInput(
  content: HtmlTableContent,
  resources: ResourceContext,
  row: number,
  column: number,
  from: number,
  to: number,
  text: string,
): HtmlTableCellInputPlan {
  const { grid } = content;
  const source = grid.table.source;
  const { cell, left, right } = resolveHtmlCellInputEndpoints(
    content,
    row,
    column,
    from,
    to,
  );
  const body = cell.cell.body;
  if (from === to && text === "")
    return { kind: "noop", offset: to - body.from };
  const normalized = text.replace(/\r\n?/g, "\n");
  const code = left.path.some((node) => node.tag === "code");
  if (
    left.text &&
    left.text === right.text &&
    (code || !normalized.includes("\n")) &&
    left.text.value.slice(left.decoded, right.decoded) === normalized
  )
    return { kind: "noop", offset: to - body.from };

  let common = 0;
  while (common < left.path.length && left.path[common] === right.path[common])
    common++;
  const joinParagraphs =
    left.path[0]?.tag === "p" &&
    right.path[0]?.tag === "p" &&
    left.path[0] !== right.path[0];
  const bridge: string[] = [];
  for (let index = left.path.length - 1; index >= common; index--) {
    const node = left.path[index];
    if (joinParagraphs && index === 0) continue;
    bridge.push(source.sliceString(node.body.to, node.syntax.to));
  }
  for (let index = common; index < right.path.length; index++) {
    const node = right.path[index];
    if (joinParagraphs && index === 0) continue;
    bridge.push(source.sliceString(node.syntax.from, node.body.from));
  }
  const prefix = encodeHtmlCellInputText(
    left.text?.value.slice(0, left.decoded) ?? "",
  );
  const suffix = encodeHtmlCellInputText(
    right.text?.value.slice(right.decoded) ?? "",
  );
  const inserted = code
    ? encodeHtmlCellInputText(normalized)
    : encodeHtmlCellInputText(normalized).replace(/\n/g, "<br>");
  const change: TableSourceChange = {
    from: left.text?.syntax.from ?? from,
    to: right.text?.syntax.to ?? to,
    insert: prefix + inserted + bridge.join("") + suffix,
  };
  const offset = change.from - body.from + prefix.length + inserted.length;
  if (change.insert === source.sliceString(change.from, change.to))
    return { kind: "noop", offset };
  const next = source.replace(
    change.from,
    change.to,
    Text.of(change.insert.split("\n")),
  );
  const read = readHtmlTableSource(
    next,
    {
      from: grid.table.syntax.from,
      to:
        grid.table.syntax.to + change.insert.length - (change.to - change.from),
    },
    grid.table.continuationPrefix,
  );
  if (read.kind === "opaque") return { kind: "rejected", reason: read.reason };
  const built = buildHtmlTableGrid(read.table);
  if (built.kind === "opaque")
    return { kind: "rejected", reason: built.reason };
  const admitted = admitHtmlTableContent(built.grid, resources);
  if (admitted.kind === "opaque")
    return { kind: "rejected", reason: admitted.reason };
  return { kind: "change", change, offset };
}
