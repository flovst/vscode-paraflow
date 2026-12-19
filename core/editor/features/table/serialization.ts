import { tableCellSource, type MarkdownTableModel } from "./sourceModel";
import type { TableSourceChange } from "./operations";

export function tableOriginalSource(
  model: MarkdownTableModel,
  table: number,
  lineBreak: string,
): string {
  const owner = model.tables[table];
  return model.source.sliceString(
    model.source.line(owner.rows[0].lineNumber).from,
    model.source.lineAt(owner.syntax.to).to,
    lineBreak,
  );
}

export function planTableFormatSource(
  model: MarkdownTableModel,
  table: number,
): readonly TableSourceChange[] | null {
  const owner = model.tables[table];
  if (!owner.editable) return null;
  const rows = owner.rows.map((row, index) =>
    row.cells.map((_, column) => tableCellSource(model, table, index, column)),
  );
  const widths = owner.alignments.map((alignment, column) =>
    Math.max(
      3 + (alignment === "center" ? 2 : alignment === "default" ? 0 : 1),
      ...rows.map((row) => row[column].length),
    ),
  );
  const lines = rows.map((row) =>
    markdownTableRowSource(
      row.map((text, column) => text.padEnd(widths[column])),
    ),
  );
  const separator = markdownTableRowSource(
    owner.alignments.map((alignment, column) => {
      const left = alignment === "left" || alignment === "center" ? ":" : "";
      const right = alignment === "right" || alignment === "center" ? ":" : "";
      return (
        left + "-".repeat(widths[column] - left.length - right.length) + right
      );
    }),
  );
  const ranges = owner.rows.map((row) => row.syntax);
  ranges.splice(1, 0, owner.separator);
  lines.splice(1, 0, separator);
  return ranges.flatMap((range, index) => {
    const to = model.source.lineAt(range.to).to;
    return model.source.sliceString(range.from, to) === lines[index]
      ? []
      : [{ from: range.from, to, insert: lines[index] }];
  });
}

export function markdownTableRowSource(cells: readonly string[]): string {
  return `| ${cells.join(" | ")} |`;
}

export function tableSeparatorTokens(
  model: MarkdownTableModel,
  table: number,
): string[] {
  const { separator } = model.tables[table];
  return model.source
    .sliceString(separator.from, separator.to)
    .match(/:?-+:?/g)!;
}
