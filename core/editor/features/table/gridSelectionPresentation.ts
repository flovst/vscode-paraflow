import { EditorView } from "@codemirror/view";
import type { HtmlTableRectangle } from "./htmlGrid";

export function presentTableGridCell(
  cell: HTMLElement,
  bounds: HtmlTableRectangle | null,
  row: number,
  column: number,
  rowSpan = 1,
  columnSpan = 1,
): void {
  const lastRow = row + rowSpan - 1;
  const lastColumn = column + columnSpan - 1;
  const selected =
    bounds !== null &&
    row >= bounds.top &&
    lastRow <= bounds.bottom &&
    column >= bounds.left &&
    lastColumn <= bounds.right;
  cell.toggleAttribute("data-grid-selected", selected);
  const edges: string[] = [];
  if (selected) {
    if (row === bounds.top) edges.push("top");
    if (lastRow === bounds.bottom) edges.push("bottom");
    if (column === bounds.left) edges.push("start");
    if (lastColumn === bounds.right) edges.push("end");
  }
  if (edges.length) cell.dataset.gridEdges = edges.join(" ");
  else cell.removeAttribute("data-grid-edges");
}

export const tableGridPresentation = EditorView.baseTheme({
  ":is(.paraflow-markdown-table, .paraflow-html-table)[data-grid-selection]":
    {
      "--paraflow-grid-color": "var(--paraflow-source-link, Highlight)",
      "--paraflow-grid-fill":
        "color-mix(in srgb, var(--paraflow-grid-color) 14%, transparent)",
    },
  ":is(.paraflow-markdown-table, .paraflow-html-table) [data-grid-selected]":
    { backgroundColor: "var(--paraflow-grid-fill)" },
  ".paraflow-html-table [data-grid-selected][style*='background-color:']": {
    backgroundImage:
      "linear-gradient(var(--paraflow-grid-fill), var(--paraflow-grid-fill))",
  },
  ":is(.paraflow-markdown-table, .paraflow-html-table) [data-grid-edges]": {
    position: "relative",
  },
  ":is(.paraflow-markdown-table, .paraflow-html-table) [data-grid-edges]::after":
    {
      content: '""',
      position: "absolute",
      // Let edge segments meet across the shared collapsed grid border.
      inset: "-.5px",
      zIndex: "1",
      pointerEvents: "none",
      border: "0 solid var(--paraflow-grid-color)",
      borderBlockStartWidth: "var(--paraflow-grid-top, 0px)",
      borderBlockEndWidth: "var(--paraflow-grid-bottom, 0px)",
      borderInlineStartWidth: "var(--paraflow-grid-start, 0px)",
      borderInlineEndWidth: "var(--paraflow-grid-end, 0px)",
    },
  "[data-grid-edges~=top]": { "--paraflow-grid-top": "2px" },
  "[data-grid-edges~=bottom]": { "--paraflow-grid-bottom": "2px" },
  "[data-grid-edges~=start]": { "--paraflow-grid-start": "2px" },
  "[data-grid-edges~=end]": { "--paraflow-grid-end": "2px" },
  "[data-grid-edges~=top][data-grid-edges~=start]::after": {
    borderStartStartRadius: "3px",
  },
  "[data-grid-edges~=top][data-grid-edges~=end]::after": {
    borderStartEndRadius: "3px",
  },
  "[data-grid-edges~=bottom][data-grid-edges~=start]::after": {
    borderEndStartRadius: "3px",
  },
  "[data-grid-edges~=bottom][data-grid-edges~=end]::after": {
    borderEndEndRadius: "3px",
  },
  ":is(.paraflow-markdown-table, .paraflow-html-table):focus, :is(.paraflow-table-cell-input, .paraflow-table-cell-content)[contenteditable]:focus":
    { outline: "none" },
});
