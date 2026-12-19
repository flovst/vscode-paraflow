import { Text } from "@codemirror/state";
import { buildHtmlTableGrid, type HtmlTableGrid } from "./htmlGrid";
import {
  readHtmlTableSource,
  htmlTableCellSource,
  type HtmlTableAttribute,
  type HtmlTableGroup,
  type HtmlTableRejection,
  type HtmlTableSource,
} from "./htmlSource";

export interface HtmlTableEditAttribute {
  readonly name: string;
  readonly source: string;
}
export interface HtmlTableEditCell {
  readonly role: "th" | "td";
  readonly rowSpan: number;
  readonly columnSpan: number;
  readonly attributes: readonly HtmlTableEditAttribute[];
  readonly body: string;
}
export interface HtmlTableEditRow {
  readonly attributes: readonly HtmlTableEditAttribute[];
  readonly cells: readonly HtmlTableEditCell[];
}
export interface HtmlTableEditGroup {
  readonly kind: HtmlTableGroup["kind"];
  readonly attributes: readonly HtmlTableEditAttribute[];
  readonly rows: readonly HtmlTableEditRow[];
}
export interface HtmlTableEditModel {
  readonly attributes: readonly HtmlTableEditAttribute[];
  readonly groups: readonly HtmlTableEditGroup[];
}
export type HtmlTableSerializationResult =
  | {
      readonly kind: "table";
      readonly source: string;
      readonly table: HtmlTableSource;
      readonly grid: HtmlTableGrid;
    }
  | { readonly kind: "opaque"; readonly reason: HtmlTableRejection | "grid" };

export function createHtmlTableEditModel(
  table: HtmlTableSource,
): HtmlTableEditModel {
  const attributes = (items: readonly HtmlTableAttribute[]) =>
    items.map(({ name, syntax }) => ({
      name,
      source: table.source.sliceString(syntax.from, syntax.to),
    }));
  return {
    attributes: attributes(table.attributes),
    groups: table.groups.map((group) => ({
      kind: group.kind,
      attributes: attributes(group.attributes),
      rows: group.rows.map((row) => ({
        attributes: attributes(row.attributes),
        cells: row.cells.map((cell) => ({
          role: cell.role,
          rowSpan: cell.rowSpan,
          columnSpan: cell.columnSpan,
          attributes: attributes(
            cell.attributes.filter(
              ({ name }) => name !== "rowspan" && name !== "colspan",
            ),
          ),
          body: htmlTableCellSource(table, cell),
        })),
      })),
    })),
  };
}

function sameAttributes(
  a: readonly HtmlTableEditAttribute[],
  b: readonly HtmlTableEditAttribute[],
) {
  return (
    a.length === b.length &&
    a.every((attr, i) => attr.name === b[i].name && attr.source === b[i].source)
  );
}

function sameModel(a: HtmlTableEditModel, b: HtmlTableEditModel) {
  return (
    sameAttributes(a.attributes, b.attributes) &&
    a.groups.length === b.groups.length &&
    a.groups.every((group, g) => {
      const other = b.groups[g];
      return (
        group.kind === other.kind &&
        sameAttributes(group.attributes, other.attributes) &&
        group.rows.length === other.rows.length &&
        group.rows.every((row, r) => {
          const otherRow = other.rows[r];
          return (
            sameAttributes(row.attributes, otherRow.attributes) &&
            row.cells.length === otherRow.cells.length &&
            row.cells.every((cell, c) => {
              const otherCell = otherRow.cells[c];
              return (
                cell.role === otherCell.role &&
                cell.rowSpan === otherCell.rowSpan &&
                cell.columnSpan === otherCell.columnSpan &&
                cell.body === otherCell.body &&
                sameAttributes(cell.attributes, otherCell.attributes)
              );
            })
          );
        })
      );
    })
  );
}

export function serializeHtmlTableEdit(
  model: HtmlTableEditModel,
): HtmlTableSerializationResult {
  const attrs = (items: readonly HtmlTableEditAttribute[]) =>
    items.map(({ source }) => ` ${source}`).join("");
  const lines = [`<table${attrs(model.attributes)}>`];
  for (const group of model.groups) {
    const explicit = group.kind !== "implicit-body";
    if (explicit) lines.push(`  <${group.kind}${attrs(group.attributes)}>`);
    for (const row of group.rows) {
      const cells = row.cells
        .map((cell) => {
          const spans =
            (cell.rowSpan === 1 ? "" : ` rowspan="${cell.rowSpan}"`) +
            (cell.columnSpan === 1 ? "" : ` colspan="${cell.columnSpan}"`);
          return `<${cell.role}${attrs(cell.attributes)}${spans}>${cell.body}</${cell.role}>`;
        })
        .join("");
      lines.push(
        `${explicit ? "    " : "  "}<tr${attrs(row.attributes)}>${cells}</tr>`,
      );
    }
    if (explicit) lines.push(`  </${group.kind}>`);
  }
  lines.push("</table>");
  const source = lines.join("\n");
  const text = Text.of(source.split("\n"));
  const read = readHtmlTableSource(text, { from: 0, to: text.length });
  if (read.kind === "opaque") return read;
  const grid = buildHtmlTableGrid(read.table);
  if (grid.kind === "opaque") return grid;
  // A syntactically valid replacement can still escape its original cell.
  if (!sameModel(model, createHtmlTableEditModel(read.table)))
    return { kind: "opaque", reason: "structure" };
  return { kind: "table", source, table: read.table, grid: grid.grid };
}
