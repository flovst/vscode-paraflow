import type { EditorView } from "@codemirror/view";
import type { TableAction } from "./actions";
import { tableFocus, tableGridBounds } from "./state";
import { tableContext } from "./context";
import { tableOriginalSource } from "./serialization";
import {
  runTableAction,
  selectTableRange,
  type TableTarget,
} from "./transaction";

export type TableControlAction =
  | TableAction
  | { kind: "copy-source" }
  | { kind: "select-tracks"; axis: "rows" | "columns" };
export const tableActionGroups: readonly (readonly [
  string,
  readonly (readonly [string, string, TableControlAction])[],
])[] = [
  [
    "Alignment",
    [
      ["Left", "Align left", { kind: "align", alignment: "left" }],
      ["Center", "Align center", { kind: "align", alignment: "center" }],
      ["Right", "Align right", { kind: "align", alignment: "right" }],
    ],
  ],
  [
    "Rows",
    [
      ["Select", "Select entire row", { kind: "select-tracks", axis: "rows" }],
      ["Above", "Insert row above", { kind: "insert-row", side: "before" }],
      ["Below", "Insert row below", { kind: "insert-row", side: "after" }],
      ["Delete", "Delete rows", { kind: "delete-rows" }],
      ["↑", "Move row up", { kind: "move", axis: "row", direction: -1 }],
      ["↓", "Move row down", { kind: "move", axis: "row", direction: 1 }],
    ],
  ],
  [
    "Columns",
    [
      [
        "Select",
        "Select entire column",
        { kind: "select-tracks", axis: "columns" },
      ],
      ["Left", "Insert column left", { kind: "insert-column", side: "before" }],
      [
        "Right",
        "Insert column right",
        { kind: "insert-column", side: "after" },
      ],
      ["Delete", "Delete columns", { kind: "delete-columns" }],
      [
        "←",
        "Move column left",
        { kind: "move", axis: "column", direction: -1 },
      ],
      [
        "→",
        "Move column right",
        { kind: "move", axis: "column", direction: 1 },
      ],
    ],
  ],
  ["Table", [["Delete table", "Delete table", { kind: "delete-table" }]]],
  [
    "Source",
    [
      ["Copy source", "Copy table source", { kind: "copy-source" }],
      ["Format source", "Format table source", { kind: "format-source" }],
    ],
  ],
];

export function refreshTableAction(
  button: HTMLButtonElement,
  action: TableControlAction,
  view: EditorView,
  target: TableTarget,
  composing: boolean,
): void {
  const table = target.model.tables[target.table];
  const focus = tableFocus(view.state);
  const own = focus?.tableFrom === table.syntax.from;
  const bounds = own ? tableGridBounds(view.state) : null;
  let boundary = false;
  if (own && action.kind === "move") {
    const first =
      action.axis === "row"
        ? (bounds?.top ?? focus!.row)
        : (bounds?.left ?? focus!.column);
    const last =
      action.axis === "row"
        ? (bounds?.bottom ?? focus!.row)
        : (bounds?.right ?? focus!.column);
    const size =
      action.axis === "row" ? table.rows.length : table.alignments.length;
    boundary = first + action.direction < 0 || last + action.direction >= size;
  }
  button.disabled =
    (view.state.readOnly &&
      action.kind !== "copy-source" &&
      action.kind !== "select-tracks") ||
    composing ||
    !own ||
    boundary;
  if (action.kind === "align") {
    const from = bounds?.left ?? focus?.column ?? 0,
      to = bounds?.right ?? from;
    const pressed =
      own &&
      table.alignments
        .slice(from, to + 1)
        .every((value) => value === action.alignment);
    button.setAttribute(
      button.getAttribute("role") === "menuitemcheckbox"
        ? "aria-checked"
        : "aria-pressed",
      String(pressed),
    );
  }
}

export function runTableControlAction(
  view: EditorView,
  target: TableTarget,
  action: TableControlAction,
): boolean {
  if (action.kind !== "copy-source" && action.kind !== "select-tracks")
    return runTableAction(view, target, action);
  const focus = tableFocus(view.state);
  if (
    target.model !== tableContext(view.state) ||
    target.model.source !== view.state.doc ||
    focus?.tableFrom !== target.model.tables[target.table].syntax.from
  )
    return false;
  if (action.kind === "select-tracks") {
    const bounds = tableGridBounds(view.state);
    const anchor = bounds ? { row: bounds.top, column: bounds.left } : focus;
    const head = bounds ? { row: bounds.bottom, column: bounds.right } : focus;
    return selectTableRange(view, target, action.axis, anchor, head);
  }
  const document = view.dom.ownerDocument!;
  const source = tableOriginalSource(
    target.model,
    target.table,
    view.state.lineBreak,
  );
  let copied = false;
  const copy = (event: ClipboardEvent) => {
    if (!event.clipboardData) return;
    event.clipboardData.setData("text/plain", source);
    event.clipboardData.setData("text/markdown", source);
    event.preventDefault();
    event.stopImmediatePropagation();
    copied = true;
  };
  document.addEventListener("copy", copy, true);
  try {
    if (!document.execCommand("copy") || !copied)
      throw new Error("TABLE_SOURCE_COPY_FAILED");
  } finally {
    document.removeEventListener("copy", copy, true);
  }
  return true;
}
