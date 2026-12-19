import { Text } from "@codemirror/state";
import type { Tree } from "@lezer/common";
import { createMathMarkdownSupport } from "../../../markdown/mathGrammar";
import { createContainerSource } from "../../containerSource";
import { serializeTableCellInput } from "./cellInput";
import {
  buildMarkdownTableModel,
  tableCellSource,
  type MarkdownTableModel,
} from "./sourceModel";
import { markdownTableRowSource, tableSeparatorTokens } from "./serialization";
import type { TableSourceChange } from "./operations";

const parser = createMathMarkdownSupport().language.parser;

function tsv(text: string): string[][] {
  if (!/[\t\n]/.test(text)) return [[text]];
  const rows: string[][] = [[]];
  let field = "",
    quoted = false,
    closed = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index++;
        } else {
          quoted = false;
          closed = true;
        }
      } else field += char;
    } else if (char === "\t" || char === "\n") {
      rows[rows.length - 1].push(field);
      field = "";
      closed = false;
      if (char === "\n" && index < text.length - 1) rows.push([]);
    } else {
      if (closed) throw new Error("Paste not applied: invalid quoted TSV.");
      if (char === '"' && !field) quoted = true;
      else field += char;
    }
  }
  if (quoted) throw new Error("Paste not applied: unclosed quoted TSV.");
  if (!text.endsWith("\n") || field || closed)
    rows[rows.length - 1].push(field);
  const width = rows.reduce((width, row) => Math.max(width, row.length), 0);
  for (const row of rows) while (row.length < width) row.push("");
  return rows;
}

export function tableClipboardMatrix(
  data: Pick<DataTransfer, "types" | "getData">,
): readonly (readonly string[])[] {
  const type = ["text/markdown", "text/plain"].find((type) =>
    data.types.includes(type),
  );
  if (type) {
    const text = data
      .getData(type)
      .replace(/\r\n?/g, "\n")
      .replace(/^\n+|\n+$/g, "");
    const source = Text.of(text.split("\n"));
    const model = buildMarkdownTableModel(source, parser.parse(text));
    const table = model.tables[0];
    if (
      model.tables.length === 1 &&
      table.editable &&
      table.syntax.from === 0 &&
      table.syntax.to === source.length
    )
      return table.rows.map((row, index) =>
        row.cells.map((_, column) => tableCellSource(model, 0, index, column)),
      );
  }
  const fallback = ["text/plain", "text/markdown"].find((type) =>
    data.types.includes(type),
  );
  if (!fallback)
    throw new Error("Paste not applied: clipboard contains no supported text.");
  return tsv(data.getData(fallback).replace(/\r\n?/g, "\n")).map((row) =>
    row.map((text) => serializeTableCellInput(text, text.length).source),
  );
}

export function planTablePasteRange(
  model: MarkdownTableModel,
  tree: Tree,
  table: number,
  bounds: { top: number; bottom: number; left: number; right: number },
  matrix: readonly (readonly string[])[],
): readonly TableSourceChange[] | null {
  const target = model.tables[table];
  if (!target.editable) return null;
  const scalar = matrix.length === 1 && matrix[0].length === 1;
  const height = scalar ? bounds.bottom - bounds.top + 1 : matrix.length;
  const width = scalar ? bounds.right - bounds.left + 1 : matrix[0].length;
  const columns = Math.max(target.alignments.length, bounds.left + width);
  const rows = Math.max(target.rows.length, bounds.top + height);
  const changes: TableSourceChange[] = [],
    added: string[] = [];
  for (let row = 0; row < rows; row++) {
    const tokens = Array.from({ length: columns }, (_, column) =>
      row < target.rows.length && column < target.alignments.length
        ? tableCellSource(model, table, row, column)
        : "",
    );
    let changed = columns !== target.alignments.length;
    if (row >= bounds.top && row < bounds.top + height)
      for (let column = bounds.left; column < bounds.left + width; column++) {
        const token =
          matrix[scalar ? 0 : row - bounds.top][
            scalar ? 0 : column - bounds.left
          ];
        changed ||= tokens[column] !== token;
        tokens[column] = token;
      }
    if (row >= target.rows.length) added.push(markdownTableRowSource(tokens));
    else if (changed)
      changes.push({
        ...target.rows[row].syntax,
        insert: markdownTableRowSource(tokens),
      });
  }
  if (columns > target.alignments.length) {
    const tokens = tableSeparatorTokens(model, table);
    while (tokens.length < columns) tokens.push("---");
    changes.push({
      ...target.separator,
      insert: markdownTableRowSource(tokens),
    });
  }
  if (added.length) {
    const last = target.rows[target.rows.length - 1];
    const from = Math.max(last.syntax.to, target.separator.to);
    const prefix = createContainerSource(model.source, tree).continuationPrefix(
      tree.resolveInner(target.syntax.from, 1),
      model.source.lineAt(from).number,
    );
    changes.push({
      from,
      to: from,
      insert: `\n${prefix}${added.join(`\n${prefix}`)}`,
    });
  }
  return changes.sort((a, b) => a.from - b.from);
}
