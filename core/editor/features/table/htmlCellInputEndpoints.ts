import type {
  HtmlContentElement,
  HtmlContentNode,
  HtmlContentText,
  HtmlTableContent,
} from "./htmlContent";
import { htmlTableCellAt } from "./htmlGrid";
import { htmlTextSegments } from "./htmlText";
import type { HtmlCellEditingModel } from "./htmlCellEditing";
interface Endpoint {
  readonly position: number;
  readonly path: readonly HtmlContentElement[];
  readonly text?: HtmlContentText;
  readonly decoded: number;
}

export function htmlCellBlockOwnsEndpoint(
  block: HtmlCellEditingModel["blocks"][number],
  endpoint: Pick<Endpoint, "position" | "path">,
): boolean {
  return (
    endpoint.position >= block.body.from &&
    endpoint.position <= block.body.to &&
    (block.kind === "paragraph"
      ? endpoint.path[0]?.tag === "p" &&
        endpoint.path[0].syntax === block.syntax
      : endpoint.path[0]?.tag !== "p")
  );
}

export function encodeHtmlCellInputText(text: string): string {
  return text.replace(
    /[&<>\r]/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\r": "&#13;" })[character]!,
  );
}

export function resolveHtmlCellInputEndpoints(
  content: HtmlTableContent,
  row: number,
  column: number,
  from: number,
  to: number,
) {
  const { grid } = content;
  const source = grid.table.source;
  const anchor = htmlTableCellAt(grid, row, column);
  const cell = content.groups[anchor.groupIndex].rows
    .find((item) => item.row === grid.table.rows[anchor.row])!
    .cells.find((item) => item.cell === anchor.cell)!;
  const body = cell.cell.body;
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < body.from ||
    to > body.to ||
    from > to
  )
    throw new RangeError("Invalid HTML input range");

  const texts: {
    text: HtmlContentText;
    path: readonly HtmlContentElement[];
  }[] = [];
  const points: Endpoint[] = [];
  function visit(
    nodes: readonly HtmlContentNode[],
    path: readonly HtmlContentElement[],
    empty: number,
  ): void {
    if (!nodes.length) points.push({ position: empty, path, decoded: 0 });
    for (const node of nodes) {
      if (node.kind === "text") texts.push({ text: node, path });
      else {
        points.push({ position: node.syntax.from, path, decoded: 0 });
        points.push({ position: node.syntax.to, path, decoded: 0 });
        if (node.tag !== "br")
          visit(node.children, [...path, node], node.body.from);
      }
    }
  }
  visit(cell.children, [], body.from);

  function endpoint(position: number): Endpoint {
    for (const entry of texts) {
      const range = entry.text.syntax;
      if (position < range.from || position > range.to) continue;
      const offset = position - range.from;
      for (const segment of htmlTextSegments(
        source.sliceString(range.from, range.to),
      )) {
        if (offset < segment.from || offset > segment.to) continue;
        if (!segment.linear && offset !== segment.from && offset !== segment.to)
          throw new RangeError("HTML input splits an entity or CRLF");
        const decoded = segment.linear
          ? segment.start + offset - segment.from
          : offset === segment.from
            ? segment.start
            : segment.end;
        return { position, ...entry, decoded };
      }
    }
    const point = points.find((item) => item.position === position);
    if (point) return point;
    throw new RangeError("HTML input endpoint is inside a tag");
  }
  const left = endpoint(from),
    right = endpoint(to);
  return { cell, left, right };
}
