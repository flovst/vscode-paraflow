import type { MarkdownTableModel } from "./sourceModel";
import { tableCellSource } from "./sourceModel";
import type { TableSourceChange } from "./operations";
import { planTableCellSource } from "./cellOperations";

export interface TableCellInputPlan {
  readonly changes: readonly TableSourceChange[];
  readonly offset: number;
}

export function planTableCellInput(
  model: MarkdownTableModel,
  table: number,
  row: number,
  column: number,
  from: number,
  to: number,
  text: string,
): TableCellInputPlan | null {
  if (!model.tables[table].editable) return null;
  const source = tableCellSource(model, table, row, column).replace(
    /[ \t]+$/,
    "",
  );
  from = Math.min(from, source.length);
  to = Math.min(to, source.length);
  text = text.replace(/\r\n?/g, "\n");
  const fragment = source.slice(0, from) + text + source.slice(to);
  const caret = from + text.length;
  if (fragment === source) return { changes: [], offset: caret };
  const serialized = serializeTableCellInput(fragment, caret);
  const changes = planTableCellSource(
    model,
    table,
    row,
    column,
    serialized.source,
  );
  return changes && { changes, offset: serialized.offset };
}

export function serializeTableCellInput(
  fragment: string,
  caret: number,
): { source: string; offset: number } {
  const leading = /^[ \t]*/.exec(fragment)![0].length;
  const trailing = fragment.length - /[ \t]*$/.exec(fragment)![0].length;
  let serialized = "",
    escaped = false;
  const offsets = [0];
  for (let index = 0; index < fragment.length; index++) {
    const character = fragment[index];
    const edgeSpace =
      (character === " " || character === "\t") &&
      (index < leading || index >= trailing);
    if (escaped && (edgeSpace || character === "\n")) {
      serialized += "\\";
      offsets[index] = serialized.length;
    }
    if (edgeSpace) {
      serialized += character === " " ? "&#32;" : "&#9;";
    } else if (character === "\n") serialized += "<br>";
    else {
      if (character === "|" && !escaped) serialized += "\\";
      serialized += character;
    }
    escaped = character === "\\" && !escaped;
    offsets.push(serialized.length);
  }
  // This space separates a terminal backslash from the table's closing pipe;
  // it remains padding rather than a user-entered cell character.
  if (escaped) serialized += " ";
  return { source: serialized, offset: offsets[caret] };
}
