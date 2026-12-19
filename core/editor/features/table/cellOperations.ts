import { tableCellSource, type MarkdownTableModel } from "./sourceModel";
import type { TableSourceChange } from "./operations";

function validCellSource(source: string): boolean {
  let escaped = false;
  for (const character of source) {
    if (character === "\r" || character === "\n") return false;
    if (character === "|" && !escaped) return false;
    escaped = character === "\\" && !escaped;
  }
  return !escaped;
}

export function planTableCellSource(
  model: MarkdownTableModel,
  table: number,
  row: number,
  column: number,
  source: string,
): readonly TableSourceChange[] | null {
  const target = model.tables[table];
  if (!target.editable) return null;
  if (tableCellSource(model, table, row, column) === source) return [];
  if (!validCellSource(source)) return null;
  const targetRow = target.rows[row];
  const cell = targetRow.cells[column];
  if (cell.body) {
    let { from, to } = cell.body;
    let insert = source;
    if (column === 0 && cell.syntax!.from === targetRow.syntax.from) {
      from = cell.syntax!.from;
      insert = `|${model.source.sliceString(from, cell.body.from)}${insert}`;
    }
    if (
      column === targetRow.cells.length - 1 &&
      cell.syntax!.to === targetRow.syntax.to
    ) {
      to = cell.syntax!.to;
      insert += `${model.source.sliceString(cell.body.to, to)}|`;
    }
    return [{ from, to, insert }];
  }
  const actual = targetRow.cells.filter((value) => value.syntax !== null);
  const added = Array<string>(column - actual.length).fill("");
  added.push(source);
  const text = added.map((value) => ` ${value} `).join("|");
  if (actual.length === 0)
    return [
      {
        from: targetRow.syntax.from,
        to: targetRow.syntax.to,
        insert: `|${text}|`,
      },
    ];
  const from = actual[actual.length - 1].syntax!.to;
  const closing = from < targetRow.syntax.to;
  return [{ from, to: from, insert: `${closing ? "" : " "}|${text}` }];
}
