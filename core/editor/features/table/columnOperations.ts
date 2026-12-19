import { tableCellSource, type MarkdownTableModel } from "./sourceModel";
import type { TableSourceChange } from "./operations";
import { markdownTableRowSource, tableSeparatorTokens } from "./serialization";

function spliceColumns(
  model: MarkdownTableModel,
  table: number,
  column: number,
  deleteCount: number,
  addColumn: boolean,
): readonly TableSourceChange[] | null {
  const target = model.tables[table];
  if (!target.editable) return null;
  const changes = target.rows.map((row, index) => {
    const cells = row.cells.map((_, column) =>
      tableCellSource(model, table, index, column),
    );
    cells.splice(column, deleteCount, ...(addColumn ? [""] : []));
    return { ...row.syntax, insert: markdownTableRowSource(cells) };
  });
  const separator = tableSeparatorTokens(model, table);
  separator.splice(column, deleteCount, ...(addColumn ? ["---"] : []));
  changes.push({
    ...target.separator,
    insert: markdownTableRowSource(separator),
  });
  return changes.sort((left, right) => left.from - right.from);
}

export function planTableInsertColumn(
  model: MarkdownTableModel,
  table: number,
  beforeColumn: number,
): readonly TableSourceChange[] | null {
  return spliceColumns(model, table, beforeColumn, 0, true);
}

export function planTableDeleteColumns(
  model: MarkdownTableModel,
  table: number,
  fromColumn: number,
  toColumn: number,
): readonly TableSourceChange[] | null {
  if (toColumn - fromColumn + 1 === model.tables[table].alignments.length)
    return planTableDelete(model, table);
  return spliceColumns(
    model,
    table,
    fromColumn,
    toColumn - fromColumn + 1,
    false,
  );
}

export function planTableDelete(
  model: MarkdownTableModel,
  table: number,
): readonly TableSourceChange[] | null {
  const target = model.tables[table];
  if (!target.editable) return null;
  return [{ ...target.syntax, insert: "" }];
}
