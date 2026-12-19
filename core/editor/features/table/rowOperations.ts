import type { Tree } from "@lezer/common";
import { createContainerSource } from "../../containerSource";
import { tableCellSource, type MarkdownTableModel } from "./sourceModel";
import type { TableSourceChange } from "./operations";
import { markdownTableRowSource } from "./serialization";
import { planTableDelete } from "./columnOperations";

export function planTableInsertRow(
  model: MarkdownTableModel,
  tree: Tree,
  table: number,
  afterRow: number,
): readonly TableSourceChange[] | null {
  const target = model.tables[table];
  if (!target.editable) return null;
  const line = model.source.lineAt(
    afterRow <= 0 ? target.separator.to : target.rows[afterRow].syntax.to,
  );
  const node = tree.resolveInner(target.syntax.from, 1);
  const prefix = createContainerSource(model.source, tree).continuationPrefix(
    node,
    line.number,
  );
  const changes: TableSourceChange[] = [
    {
      from: line.to,
      to: line.to,
      insert: `\n${prefix}${markdownTableRowSource(target.alignments.map((_, column) => (afterRow === -1 ? tableCellSource(model, table, 0, column) : "")))}`,
    },
  ];
  if (afterRow === -1)
    changes.unshift({
      ...target.rows[0].syntax,
      insert: markdownTableRowSource(target.alignments.map(() => "")),
    });
  return changes;
}

export function planTableDeleteBodyRow(
  model: MarkdownTableModel,
  table: number,
  row: number,
): readonly TableSourceChange[] | null {
  const target = model.tables[table];
  if (!target.editable) return null;
  const line = model.source.line(target.rows[row].lineNumber);
  return [{ from: line.from - 1, to: line.to, insert: "" }];
}

export function planTableDeleteRow(
  model: MarkdownTableModel,
  table: number,
  row: number,
): readonly TableSourceChange[] | null {
  const target = model.tables[table];
  if (!target.editable) return null;
  if (row > 0) return planTableDeleteBodyRow(model, table, row);
  if (target.rows.length === 1) return planTableDelete(model, table);
  const promoted = target.rows[1].cells.map((_, column) =>
    tableCellSource(model, table, 1, column),
  );
  return [
    { ...target.rows[0].syntax, insert: markdownTableRowSource(promoted) },
    ...planTableDeleteBodyRow(model, table, 1)!,
  ];
}
