import type { MarkdownTableModel, TableAlignment } from "./sourceModel";

export interface TableSourceChange {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

export function planTableAlignment(
  model: MarkdownTableModel,
  table: number,
  fromColumn: number,
  toColumn: number,
  alignment: TableAlignment,
): readonly TableSourceChange[] | null {
  const target = model.tables[table];
  if (!target.editable) return null;
  const next =
    alignment !== "default" &&
    target.alignments
      .slice(fromColumn, toColumn + 1)
      .every((value) => value === alignment)
      ? "default"
      : alignment;
  const separator = model.source.sliceString(
    target.separator.from,
    target.separator.to,
  );
  const cells = [...separator.matchAll(/:?-+:?/g)];
  const changes: TableSourceChange[] = [];
  for (let column = fromColumn; column <= toColumn; column++) {
    const cell = cells[column];
    const dashes = cell[0].replace(/:/g, "");
    const insert =
      (next === "left" || next === "center" ? ":" : "") +
      dashes +
      (next === "right" || next === "center" ? ":" : "");
    if (insert !== cell[0]) {
      const from = target.separator.from + cell.index;
      changes.push({ from, to: from + cell[0].length, insert });
    }
  }
  return changes;
}
