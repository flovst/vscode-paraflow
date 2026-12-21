import type { Parser, SyntaxNode, Tree } from "@lezer/common";
import { createContainerSource } from "../../containerSource";
import { Text } from "@codemirror/state";
import { shorthandRangeAt } from "../../../markdown/shorthand";
import { documentText } from "../../../markdown/documentText";
import type { ResourceContext } from "../../../preview/resourceResolver";
import { readMarkdownDefinitionFacts } from "../../../preview/markdownRenderer";
import { admitHtmlTableContent, type HtmlTableContent } from "./htmlContent";
import { prefixHtmlTableReplacement, readHtmlTableSource } from "./htmlSource";
import { buildHtmlTableGrid } from "./htmlGrid";
import { findHtmlTableOwners } from "./htmlOwner";
import type { TableSourceChange } from "./operations";
import {
  planHtmlTableColumnAlignment,
  type TableVerticalAlignment,
} from "./htmlFormat";
import {
  buildMarkdownTableModel,
  type MarkdownTableModel,
  type TableAlignment,
} from "./sourceModel";
import {
  ConversionRejection,
  rejectConversion,
  markdownConversionRuns,
  htmlConversionRuns,
  conversionRunsHtml,
  conversionRunsMarkdown,
  type ConversionRun,
} from "./conversionInline";

export type TableConversionPlan =
  | { kind: "rejected"; reason: string }
  | { kind: "change"; change: TableSourceChange; preview: HtmlTableContent };

interface SemanticTable {
  alignments: readonly TableAlignment[];
  rows: readonly (readonly ConversionRun[][])[];
}
function htmlSemantics(
  content: HtmlTableContent,
  resources: ResourceContext,
): SemanticTable {
  const noMetadata = (value: {
    attributes: readonly unknown[];
    styles: readonly unknown[];
  }) => {
    if (value.attributes.length || value.styles.length)
      rejectConversion(
        "Table, group or row metadata cannot be represented in Markdown.",
      );
  };
  noMetadata(content);
  const groups = content.groups;
  const implicit =
    groups.length === 1 && groups[0].group.kind === "implicit-body";
  const canonical =
    groups[0].group.kind === "thead" &&
    groups[0].rows.length === 1 &&
    (groups.length === 1 ||
      (groups.length === 2 && groups[1].group.kind === "tbody"));
  if (!implicit && !canonical)
    rejectConversion("Row groups do not express one header and one body.");
  for (const group of groups) noMetadata(group);
  const rows = groups.flatMap((group) => group.rows),
    alignments: TableAlignment[] = [];
  const cells = rows.map((row, r) => {
    noMetadata(row);
    return row.cells.map((cell, c) => {
      if (cell.cell.rowSpan !== 1 || cell.cell.columnSpan !== 1)
        rejectConversion("Spanning cells cannot be represented in Markdown.");
      if (cell.cell.role !== (r === 0 ? "th" : "td"))
        rejectConversion(
          "Only a complete header row followed by data rows is representable.",
        );
      if (cell.styles.some((style) => style.property === "vertical-align"))
        rejectConversion(
          "Remove vertical alignment before converting the table to Markdown.",
        );
      if (
        cell.attributes.length ||
        cell.styles.some(
          (style) =>
            style.property !== "text-align" ||
            !["left", "center", "right"].includes(style.value),
        )
      )
        rejectConversion(
          "Cell attributes or styles cannot be represented in Markdown.",
        );
      const alignment = (cell.styles[0]?.value ?? "default") as TableAlignment;
      if (r === 0) alignments.push(alignment);
      else if (alignments[c] !== alignment)
        rejectConversion(
          "Alignment must be consistent throughout each column.",
        );
      return htmlConversionRuns(cell.children, resources);
    });
  });
  return { alignments, rows: cells };
}
function markdownSemantics(
  model: MarkdownTableModel,
  tree: Tree,
  table: number,
  resources: ResourceContext,
  parser: Parser,
): SemanticTable {
  const owner = model.tables[table];
  if (!owner.editable) rejectConversion("This Markdown table is not editable.");
  const source = documentText(model.source),
    references = readMarkdownDefinitionFacts(source);
  const rows = owner.rows.map((row) =>
    row.cells.map((cell) => {
      if (!cell.body || cell.body.from === cell.body.to) return [];
      let root = tree.resolve(cell.body.from, 1);
      while (root.name !== "TableCell") root = root.parent!;
      return markdownConversionRuns(
        root,
        source,
        resources,
        references,
        parser,
        (from, to) =>
          shorthandRangeAt(model.source, tree, from, to) !== undefined,
      );
    }),
  );
  return { alignments: owner.alignments, rows };
}
function markdownTableNode(tree: Tree, from: number): SyntaxNode {
  let node = tree.resolve(from, 1);
  while (node.name !== "Table") node = node.parent!;
  return node;
}
function htmlSource(table: SemanticTable): string {
  const row = (cells: readonly ConversionRun[][], header: boolean) => {
    const tag = header ? "th" : "td";
    return (
      "<tr>" +
      cells
        .map(
          (cell, c) =>
            `<${tag}${table.alignments[c] === "default" ? "" : ` style="text-align:${table.alignments[c]}"`}>${conversionRunsHtml(cell)}</${tag}>`,
        )
        .join("") +
      "</tr>"
    );
  };
  return `<table>\n<thead>\n${row(table.rows[0], true)}\n</thead>\n<tbody>\n${table.rows
    .slice(1)
    .map((cells) => row(cells, false))
    .join("\n")}\n</tbody>\n</table>`;
}
function preview(
  table: SemanticTable,
  resources: ResourceContext,
): { source: string; content: HtmlTableContent } {
  const source = htmlSource(table),
    text = Text.of(source.split("\n"));
  const read = readHtmlTableSource(text, { from: 0, to: text.length });
  if (read.kind !== "table")
    rejectConversion(`Generated HTML failed source admission: ${read.reason}.`);
  const grid = buildHtmlTableGrid(read.table);
  if (grid.kind !== "grid")
    rejectConversion(`Generated HTML failed grid admission: ${grid.reason}.`);
  const admitted = admitHtmlTableContent(grid.grid, resources);
  if (admitted.kind !== "table")
    rejectConversion(
      `Generated HTML failed content admission: ${admitted.reason}.`,
    );
  if (!sameSemantics(table, htmlSemantics(admitted.content, resources)))
    rejectConversion("HTML serialization would change table semantics.");
  return { source, content: admitted.content };
}
function sameSemantics(a: SemanticTable, b: SemanticTable): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
function planned(action: () => TableConversionPlan): TableConversionPlan {
  try {
    return action();
  } catch (error) {
    if (error instanceof ConversionRejection)
      return { kind: "rejected", reason: error.reason };
    throw error;
  }
}
export function planMarkdownTableToHtml(
  model: MarkdownTableModel,
  tree: Tree,
  table: number,
  resources: ResourceContext,
  parser: Parser,
): TableConversionPlan {
  if (!Number.isInteger(table) || table < 0 || table >= model.tables.length)
    throw new RangeError("Invalid Markdown table index");
  return planned(() => {
    const owner = model.tables[table];
    const semantics = markdownSemantics(model, tree, table, resources, parser),
      result = preview(semantics, resources);
    const prefix = createContainerSource(model.source, tree).continuationPrefix(
      markdownTableNode(tree, owner.syntax.from),
      owner.rows[0].lineNumber,
    );
    return {
      kind: "change",
      change: {
        ...owner.syntax,
        insert: prefixHtmlTableReplacement(result.source, prefix),
      },
      preview: result.content,
    };
  });
}

export function planMarkdownTableVerticalAlignment(
  model: MarkdownTableModel,
  tree: Tree,
  table: number,
  resources: ResourceContext,
  parser: Parser,
  columns: { first: number; last: number },
  value: TableVerticalAlignment,
): TableConversionPlan {
  const conversion = planMarkdownTableToHtml(
    model,
    tree,
    table,
    resources,
    parser,
  );
  if (conversion.kind === "rejected") return conversion;
  const alignment = planHtmlTableColumnAlignment(
    conversion.preview,
    resources,
    columns.first,
    columns.last,
    { property: "vertical-align", value },
  );
  if (alignment.kind !== "change")
    return {
      kind: "rejected",
      reason:
        alignment.kind === "rejected"
          ? `Vertical alignment cannot be represented in this HTML table (${alignment.reason}).`
          : "Vertical alignment requires a selected column.",
    };
  return {
    kind: "change",
    change: {
      ...conversion.change,
      insert: prefixHtmlTableReplacement(
        alignment.source,
        createContainerSource(model.source, tree).continuationPrefix(
          markdownTableNode(tree, conversion.change.from),
          model.tables[table].rows[0].lineNumber,
        ),
      ),
    },
    preview: alignment.content,
  };
}
export function planHtmlTableToMarkdown(
  content: HtmlTableContent,
  resources: ResourceContext,
  parser: Parser,
): TableConversionPlan {
  return planned(() => {
    const table = content.grid.table,
      source = documentText(table.source),
      range = table.syntax;
    if (
      !findHtmlTableOwners(table.source, parser.parse(source)).some(
        (owner) =>
          owner.syntax.from === range.from && owner.syntax.to === range.to,
      )
    )
      rejectConversion(
        "Only complete, current HTML table owners can be converted.",
      );
    const intended = htmlSemantics(content, resources);
    const rows = intended.rows.map(
      (cells) => `| ${cells.map(conversionRunsMarkdown).join(" | ")} |`,
    );
    rows.splice(
      1,
      0,
      `| ${intended.alignments.map((value) => ({ default: "---", left: ":---", center: ":---:", right: "---:" })[value]).join(" | ")} |`,
    );
    const insert = prefixHtmlTableReplacement(
        rows.join("\n"),
        table.continuationPrefix,
      ),
      candidate = source.slice(0, range.from) + insert + source.slice(range.to);
    const tree = parser.parse(candidate),
      model = buildMarkdownTableModel(Text.of(candidate.split("\n")), tree);
    const index = model.tables.findIndex(
      (owner) =>
        owner.syntax.from === range.from &&
        owner.syntax.to === range.from + insert.length,
    );
    if (index === -1)
      rejectConversion(
        "The converted source does not parse as the same complete table.",
      );
    const forward = planMarkdownTableToHtml(
      model,
      tree,
      index,
      resources,
      parser,
    );
    if (
      forward.kind !== "change" ||
      !sameSemantics(intended, htmlSemantics(forward.preview, resources))
    )
      rejectConversion("Markdown serialization would change table semantics.");
    return {
      kind: "change",
      change: { ...range, insert },
      preview: forward.preview,
    };
  });
}
