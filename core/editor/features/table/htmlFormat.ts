import type { ResourceContext } from "../../../preview/resourceResolver";
import {
  admitHtmlTableContent,
  parseHtmlTableStyles,
  type HtmlTableCellContent,
  type HtmlTableContent,
  type HtmlTableContentRejection,
} from "./htmlContent";
import {
  closeHtmlTableSelection,
  type HtmlTableGrid,
  type HtmlTableRectangle,
} from "./htmlGrid";
import type { HtmlTableCell, HtmlTableSource } from "./htmlSource";
import {
  createHtmlTableEditModel,
  serializeHtmlTableEdit,
  type HtmlTableSerializationResult,
} from "./htmlSerialization";

export type HtmlTableFormatProperty =
  | "text-align"
  | "vertical-align"
  | "font-weight"
  | "font-style"
  | "text-decoration-line"
  | "font-size"
  | "color"
  | "background-color"
  | "white-space";
export type HtmlTableFormatAction =
  | {
      readonly kind: "style";
      readonly property: HtmlTableFormatProperty;
      readonly value: string | null;
    }
  | { readonly kind: "reset-styles" }
  | { readonly kind: "role"; readonly role: "th" | "td" };
export type HtmlTableFormatPlan =
  | { readonly kind: "noop" }
  | {
      readonly kind: "rejected";
      readonly reason:
        | "role-attributes"
        | HtmlTableContentRejection
        | Extract<HtmlTableSerializationResult, { kind: "opaque" }>["reason"];
    }
  | {
      readonly kind: "change";
      readonly source: string;
      readonly table: HtmlTableSource;
      readonly grid: HtmlTableGrid;
      readonly selection: HtmlTableRectangle;
      readonly content: HtmlTableContent;
    };

export type TableVerticalAlignment = "top" | "middle" | "bottom";

export type HtmlTableColumnAlignment =
  | { property: "text-align"; value: "left" | "center" | "right" }
  | { property: "vertical-align"; value: TableVerticalAlignment };

export function htmlTableColumnAlignmentState(
  cells: readonly HtmlTableCellContent[],
  { property, value }: HtmlTableColumnAlignment,
): boolean | "mixed" {
  const matching = cells.filter((cell) =>
    cell.styles.some(
      (style) => style.property === property && style.value === value,
    ),
  ).length;
  return matching > 0 && (matching === cells.length || "mixed");
}

export function htmlTableCellsInColumns(
  content: HtmlTableContent,
  first: number,
  last: number,
): readonly HtmlTableCellContent[] {
  const selected = new Set(
    content.grid.anchors
      .filter(
        ({ cell, column }) =>
          column <= last && column + cell.columnSpan > first,
      )
      .map(({ cell }) => cell),
  );
  return content.groups.flatMap((group) =>
    group.rows.flatMap((row) =>
      row.cells.filter(({ cell }) => selected.has(cell)),
    ),
  );
}

export function planHtmlTableColumnAlignment(
  content: HtmlTableContent,
  resources: ResourceContext,
  first: number,
  last: number,
  alignment: HtmlTableColumnAlignment,
): HtmlTableFormatPlan {
  const cells = htmlTableCellsInColumns(content, first, last);
  return planHtmlTableFormatCells(
    content,
    resources,
    { top: 0, bottom: content.grid.rows - 1, left: first, right: last },
    {
      kind: "style",
      property: alignment.property,
      value:
        htmlTableColumnAlignmentState(cells, alignment) === true
          ? null
          : alignment.value,
    },
    new Set(cells.map(({ cell }) => cell)),
  );
}

export function planHtmlTableFormat(
  content: HtmlTableContent,
  resources: ResourceContext,
  rectangle: HtmlTableRectangle,
  action: HtmlTableFormatAction,
): HtmlTableFormatPlan {
  const closed = closeHtmlTableSelection(content.grid, rectangle);
  if (
    closed.top !== rectangle.top ||
    closed.left !== rectangle.left ||
    closed.bottom !== rectangle.bottom ||
    closed.right !== rectangle.right
  )
    throw new RangeError("HTML table format requires a closed selection");
  const selected = new Set(
    content.grid.anchors
      .filter(
        (anchor) =>
          anchor.row >= rectangle.top &&
          anchor.row <= rectangle.bottom &&
          anchor.column >= rectangle.left &&
          anchor.column <= rectangle.right,
      )
      .map(({ cell }) => cell),
  );
  return planHtmlTableFormatCells(
    content,
    resources,
    rectangle,
    action,
    selected,
  );
}

function planHtmlTableFormatCells(
  content: HtmlTableContent,
  resources: ResourceContext,
  rectangle: HtmlTableRectangle,
  action: HtmlTableFormatAction,
  selected: ReadonlySet<HtmlTableCell>,
): HtmlTableFormatPlan {
  const declaration =
    action.kind === "style" && action.value !== null
      ? parseHtmlTableStyles(`${action.property}: ${action.value}`)
      : null;
  if (
    action.kind === "style" &&
    action.value !== null &&
    (action.value.includes(";") ||
      declaration?.length !== 1 ||
      declaration[0].property !== action.property)
  )
    throw new RangeError("Invalid HTML table style value");
  const cells = content.groups.flatMap((group) =>
    group.rows.flatMap((row) => row.cells),
  );
  if (
    action.kind === "role" &&
    action.role === "td" &&
    cells.some(
      ({ cell }) =>
        selected.has(cell) &&
        cell.role === "th" &&
        cell.attributes.some(({ name }) => name === "scope" || name === "abbr"),
    )
  )
    return { kind: "rejected", reason: "role-attributes" };
  const model = createHtmlTableEditModel(content.grid.table);
  let index = 0,
    changed = false;
  const edited = {
    ...model,
    groups: model.groups.map((group) => ({
      ...group,
      rows: group.rows.map((row) => ({
        ...row,
        cells: row.cells.map((cell) => {
          const original = cells[index++];
          if (!selected.has(original.cell)) return cell;
          if (action.kind === "role") {
            if (cell.role === action.role) return cell;
            changed = true;
            return { ...cell, role: action.role };
          }
          let styles = original.styles;
          if (action.kind === "reset-styles") {
            if (!cell.attributes.some(({ name }) => name === "style"))
              return cell;
            styles = [];
          } else {
            const previous = styles.find(
              ({ property }) => property === action.property,
            );
            if (
              action.value === null
                ? !previous
                : previous?.value === declaration![0].value
            )
              return cell;
            styles =
              action.value === null
                ? styles.filter(({ property }) => property !== action.property)
                : previous
                  ? styles.map((item) =>
                      item.property === action.property
                        ? declaration![0]
                        : item,
                    )
                  : [...styles, declaration![0]];
          }
          changed = true;
          const replacement = {
            name: "style",
            source: `style="${styles.map(({ property, value }) => `${property}: ${value}`).join("; ")}"`,
          };
          const attributes = cell.attributes.flatMap((attribute) =>
            attribute.name !== "style"
              ? [attribute]
              : styles.length
                ? [replacement]
                : [],
          );
          if (
            styles.length &&
            !cell.attributes.some(({ name }) => name === "style")
          )
            attributes.push(replacement);
          return { ...cell, attributes };
        }),
      })),
    })),
  };
  if (!changed) return { kind: "noop" };
  const result = serializeHtmlTableEdit(edited);
  if (result.kind === "opaque")
    return { kind: "rejected", reason: result.reason };
  const admitted = admitHtmlTableContent(result.grid, resources);
  if (admitted.kind === "opaque")
    return { kind: "rejected", reason: admitted.reason };
  return {
    kind: "change",
    source: result.source,
    table: result.table,
    grid: result.grid,
    selection: { ...rectangle },
    content: admitted.content,
  };
}
