import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { LivePreviewDependencies } from "../../livePreview";
import { describeTableCell } from "./cellProjection";
import { tableContext } from "./context";
import { markdownTableRowSource, tableSeparatorTokens } from "./serialization";
import { tableCellSource } from "./sourceModel";
import { tableGridBounds, tableGridSelection } from "./state";
import {
  runTableRangeClear,
  runTableRangePaste,
  type TableTarget,
} from "./transaction";
import { tableClipboardMatrix } from "./paste";

function cellText(
  state: EditorState,
  table: number,
  row: number,
  column: number,
  dependencies: LivePreviewDependencies,
) {
  const body = tableContext(state)!.tables[table].rows[row].cells[column].body;
  if (!body) return "";
  const descriptors = describeTableCell(
    state,
    table,
    row,
    column,
    [],
    dependencies,
  );
  const hidden = descriptors.filter((item) => item.kind === "hide");
  const replacements = descriptors.filter(
    (item) => item.kind !== "hide" && item.kind !== "style",
  );
  const boundaries = [
    ...new Set([
      body.from,
      body.to,
      ...descriptors.flatMap((item) => [item.from, item.to]),
    ]),
  ].sort((a, b) => a - b);
  let result = "";
  for (let index = 0; index < boundaries.length - 1; index++) {
    const from = boundaries[index];
    if (hidden.some((item) => item.from <= from && from < item.to)) continue;
    const replacement = replacements.find((item) => item.from === from);
    if (replacement) {
      result +=
        replacement.kind === "wiki"
          ? replacement.map.text
          : replacement.kind === "replace"
            ? replacement.text
            : replacement.kind === "math"
              ? replacement.source
              : replacement.alt;
      while (boundaries[index + 1] < replacement.to) index++;
    } else result += state.doc.sliceString(from, boundaries[index + 1]);
  }
  return result;
}

export function tableRangeClipboard(
  state: EditorState,
  table: number,
  bounds: { top: number; bottom: number; left: number; right: number },
  dependencies: LivePreviewDependencies = { imageUri: () => undefined },
): Record<"text/plain" | "text/markdown", string> {
  const model = tableContext(state)!;
  const plain: string[][] = [],
    markdown: string[] = [];
  for (let row = bounds.top; row <= bounds.bottom; row++) {
    const text: string[] = [],
      tokens: string[] = [];
    for (let column = bounds.left; column <= bounds.right; column++) {
      text.push(cellText(state, table, row, column, dependencies));
      tokens.push(tableCellSource(model, table, row, column));
    }
    plain.push(text);
    markdown.push(markdownTableRowSource(tokens));
    if (row === bounds.top)
      markdown.push(
        markdownTableRowSource(
          tableSeparatorTokens(model, table).slice(
            bounds.left,
            bounds.right + 1,
          ),
        ),
      );
  }
  const field = (text: string) =>
    /[\t\r\n"]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  return {
    "text/plain":
      plain.length === 1 && plain[0].length === 1
        ? plain[0][0]
        : plain.map((row) => row.map(field).join("\t")).join("\n"),
    "text/markdown": markdown.join("\n"),
  };
}

export function createTableRangeClipboard(
  view: EditorView,
  dom: HTMLElement,
  target: () => TableTarget,
  onError: (error: unknown) => void,
  dependencies: LivePreviewDependencies,
): { destroy(): void } {
  const document = dom.ownerDocument!;
  let composing = false;
  const compositionstart = () => {
    composing = true;
  };
  const compositionend = () => {
    composing = false;
  };
  const ownedRange = () =>
    dom.contains(dom.ownerDocument!.activeElement) &&
    !document.activeElement!.closest(
      ".paraflow-table-actions, .paraflow-table-toolbar",
    ) &&
    tableGridSelection(view.state)?.tableFrom ===
      target().model.tables[target().table].syntax.from;
  const clipboard = (event: ClipboardEvent) => {
    if (event.defaultPrevented || !ownedRange()) return;
    const owner = target();
    const selection = tableGridSelection(view.state);
    if (selection?.tableFrom !== owner.model.tables[owner.table].syntax.from)
      return;
    event.preventDefault();
    event.stopPropagation();
    try {
      if (
        owner.model !== tableContext(view.state) ||
        owner.model.source !== view.state.doc
      )
        throw new Error("TABLE_VIEW_TARGET_STALE");
      if (event.type === "paste" && (composing || view.state.readOnly)) return;
      if (!event.clipboardData)
        throw new Error("Table clipboard data is unavailable");
      if (event.type === "paste") {
        runTableRangePaste(
          view,
          owner,
          tableClipboardMatrix(event.clipboardData),
        );
        return;
      }
      const payload = tableRangeClipboard(
        view.state,
        owner.table,
        tableGridBounds(view.state)!,
        dependencies,
      );
      event.clipboardData.setData("text/plain", payload["text/plain"]);
      event.clipboardData.setData("text/markdown", payload["text/markdown"]);
      if (event.type === "cut") runTableRangeClear(view, owner, "delete.cut");
    } catch (error) {
      onError(error);
    }
  };
  const keydown = (event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      (event.key !== "Delete" && event.key !== "Backspace") ||
      !ownedRange()
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    try {
      runTableRangeClear(view, target());
    } catch (error) {
      onError(error);
    }
  };
  // Gecko routes clipboard events from its native text selection, even when a
  // table range control owns focus. Capture before the root editor handles it.
  document.addEventListener("copy", clipboard, true);
  document.addEventListener("cut", clipboard, true);
  document.addEventListener("paste", clipboard, true);
  dom.addEventListener("compositionstart", compositionstart, true);
  dom.addEventListener("compositionend", compositionend, true);
  dom.addEventListener("keydown", keydown);
  return {
    destroy() {
      document.removeEventListener("copy", clipboard, true);
      document.removeEventListener("cut", clipboard, true);
      document.removeEventListener("paste", clipboard, true);
      dom.removeEventListener("compositionstart", compositionstart, true);
      dom.removeEventListener("compositionend", compositionend, true);
      dom.removeEventListener("keydown", keydown);
    },
  };
}
