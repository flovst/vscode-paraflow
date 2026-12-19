import type { MarkdownTableModel } from "./sourceModel";
import type { TableSourceChange } from "./operations";
import { planTableCellSource } from "./cellOperations";

export function planTableClearRange(
  model: MarkdownTableModel,
  table: number,
  bounds: { top: number; bottom: number; left: number; right: number },
): readonly TableSourceChange[] | null {
  if (!model.tables[table].editable) return null;
  const changes: TableSourceChange[] = [];
  for (let row = bounds.top; row <= bounds.bottom; row++)
    for (let column = bounds.left; column <= bounds.right; column++)
      changes.push(...planTableCellSource(model, table, row, column, "")!);
  return changes;
}
