import { tableCellSource, type MarkdownTableModel } from "./sourceModel";
import type { TableSourceChange } from "./operations";
import { markdownTableRowSource, tableSeparatorTokens } from "./serialization";

export function planTableMove(
  model: MarkdownTableModel,
  table: number,
  axis: "row" | "column",
  first: number,
  last: number,
  destination: number,
): readonly TableSourceChange[] | null {
  const target = model.tables[table];
  if (!target.editable) return null;
  if (destination === first) return [];
  const count = axis === "row" ? target.rows.length : target.alignments.length;
  const order = Array.from({ length: count }, (_, index) => index);
  const moved = order.splice(first, last - first + 1);
  order.splice(destination, 0, ...moved);
  const changes = target.rows.map((row, index) => {
    const cells = row.cells.map((_, column) =>
      tableCellSource(
        model,
        table,
        axis === "row" ? order[index] : index,
        axis === "column" ? order[column] : column,
      ),
    );
    return { ...row.syntax, insert: markdownTableRowSource(cells) };
  });
  if (axis === "column") {
    const tokens = tableSeparatorTokens(model, table);
    changes.push({
      ...target.separator,
      insert: markdownTableRowSource(order.map((column) => tokens[column])),
    });
  }
  return changes
    .filter(
      ({ from, to, insert }) => model.source.sliceString(from, to) !== insert,
    )
    .sort((left, right) => left.from - right.from);
}
