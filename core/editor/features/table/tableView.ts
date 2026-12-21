import type { EditorView, ViewUpdate } from "@codemirror/view";
import { runTableAction, type TableTarget } from "./transaction";
import type { TableCellInputOptions } from "./cellInputView";
import {
  createTableCellInputView,
  type TableCellInputView,
} from "./cellInputView";
import { tableContext } from "./context";
import { tableFocus, tableGridSelection, type TableFocus } from "./state";
import { createTableSelectionView } from "./selectionView";
import { createTableSelectionDrag } from "./selectionDrag";
import { createTableSelectionKeyboard } from "./selectionKeyboard";
import { createTableRangeClipboard } from "./clipboard";
import { createTableToolbar } from "./toolbar";
import { createTableEdgeDrag } from "./edgeDrag";
import type { TableWrapPreference } from "./wrapPreference";
import { tableTrackShortcut } from "./trackShortcut";
import { bindTableCellPointer } from "./cellPointer";

export interface MarkdownTableView {
  readonly dom: HTMLElement;
  refresh(target: TableTarget): void;
  update(update: ViewUpdate): void;
  focus(row: number, column: number, anchor: number, head: number): boolean;
  destroy(): void;
  cell(row: number, column: number): TableCellInputView;
}

export interface MarkdownTableViewOptions extends Omit<
  TableCellInputOptions,
  "onEnter" | "onKeyDown"
> {
  tableAutoWrap?: TableWrapPreference;
  onEnter(row: number, column: number): void;
  onKeyDown?(event: KeyboardEvent, row: number, column: number): void;
}

export function createMarkdownTableView(
  view: EditorView,
  target: TableTarget,
  options: MarkdownTableViewOptions,
): MarkdownTableView {
  const document = view.dom.ownerDocument!;
  const dom = document.createElement("div");
  dom.className = "paraflow-markdown-table";
  dom.style.overflowX = "auto";
  dom.style.maxWidth = "100%";
  dom.style.minWidth = "0";
  dom.style.paddingInline = ".35em";
  dom.style.boxSizing = "border-box";
  let cells: TableCellInputView[][] = [];
  let selection: ReturnType<typeof createTableSelectionView> | undefined;
  let drag: ReturnType<typeof createTableSelectionDrag> | undefined;
  let keyboard: ReturnType<typeof createTableSelectionKeyboard> | undefined;
  let clipboard: ReturnType<typeof createTableRangeClipboard> | undefined;
  let toolbar: ReturnType<typeof createTableToolbar> | undefined;
  let edgeDrag: ReturnType<typeof createTableEdgeDrag> | undefined;
  let lastFocus = tableFocus(view.state);
  let readOnly = view.state.readOnly;
  let pendingActive: Element | null = null;
  let generation = 0,
    alive = true;
  const applyWrap = () => {
    const wrap = options.tableAutoWrap?.get() ?? true;
    for (const row of cells)
      for (const input of row) {
        input.dom.style.whiteSpace = wrap ? "pre-wrap" : "pre";
        (input.dom.parentElement as HTMLElement).style.overflowWrap = wrap
          ? "anywhere"
          : "normal";
      }
  };
  const validate = (next: TableTarget) => {
    if (
      next.model !== tableContext(view.state) ||
      next.model.source !== view.state.doc
    )
      throw new Error("TABLE_VIEW_TARGET_STALE");
    if (!next.model.tables[next.table].editable)
      throw new Error("TABLE_VIEW_OWNER_NOT_EDITABLE");
  };
  const owns = (focus: TableFocus | null, owner: TableTarget) =>
    focus?.tableFrom === owner.model.tables[owner.table].syntax.from;
  const moveTracks = (event: KeyboardEvent) => {
    const move = tableTrackShortcut(event);
    if (
      !move ||
      view.state.readOnly ||
      view.composing ||
      cells.some((row) => row.some((cell) => cell.composing)) ||
      !owns(tableFocus(view.state), target)
    )
      return false;
    event.preventDefault();
    event.stopPropagation();
    runTableAction(view, target, {
      kind: "move",
      followSelection: true,
      ...move,
    });
    return true;
  };
  const moveSelectedTracks = (event: KeyboardEvent) => {
    if (
      !tableGridSelection(view.state) ||
      !dom.contains(document.activeElement) ||
      (event.target as Element).closest(
        ".paraflow-table-actions, .paraflow-table-toolbar",
      )
    )
      return;
    try {
      moveTracks(event);
    } catch (error) {
      options.onError(error);
    }
  };
  const release = () => {
    edgeDrag?.destroy();
    toolbar?.destroy();
    clipboard?.destroy();
    keyboard?.destroy();
    drag?.destroy();
    selection?.destroy();
    for (const row of cells) for (const cell of row) cell.destroy();
    cells = [];
  };
  const build = () => {
    release();
    const source = target.model.tables[target.table];
    const table = document.createElement("table");
    const inputs = new Map<Element, TableCellInputView>();
    table.style.borderCollapse = "collapse";
    table.style.tableLayout = "auto";
    table.style.width = "100%";
    const header = document.createElement("thead"),
      body = document.createElement("tbody");
    table.append(header, body);
    cells = source.rows.map((row, rowIndex) => {
      const line = document.createElement("tr");
      (row.header ? header : body).append(line);
      return row.cells.map((_, column) => {
        const slot = document.createElement(row.header ? "th" : "td");
        if (row.header) slot.setAttribute("scope", "col");
        slot.style.verticalAlign =
          "var(--paraflow-table-cell-vertical-align, top)";
        slot.style.minWidth = "1em";
        slot.style.border = "var(--paraflow-table-cell-border, 1px solid var(--paraflow-table-border, ButtonBorder))";
        slot.style.padding = "var(--paraflow-table-cell-padding, .35em .5em)";
        slot.style.overflowWrap = "anywhere";
        slot.style.textAlign =
          source.alignments[column] === "default"
            ? "start"
            : source.alignments[column];
        const input = createTableCellInputView(view, target, rowIndex, column, {
          preview: options.preview,
          links: options.links,
          onError: options.onError,
          onEnter: () => options.onEnter(rowIndex, column),
          onKeyDown: (event) => {
            if (!moveTracks(event))
              options.onKeyDown?.(event, rowIndex, column);
          },
        });
        slot.append(input.dom);
        inputs.set(slot, input);
        line.append(slot);
        return input;
      });
    });
    dom.replaceChildren(table);
    const focusAtPoint = bindTableCellPointer(table, inputs, options.onError);
    selection = createTableSelectionView(
      view,
      dom,
      () => target,
      (row, column) => {
        cells[row][column].focus(0, 0);
      },
      options.onError,
    );
    selection.refresh();
    drag = createTableSelectionDrag(
      view,
      dom,
      () => target,
      (row, column) => cells[row][column],
      options.onError,
    );
    keyboard = createTableSelectionKeyboard(
      view,
      dom,
      () => target,
      (row, column) => cells[row][column],
      options.onError,
    );
    clipboard = createTableRangeClipboard(
      view,
      dom,
      () => target,
      options.onError,
      options.preview,
    );
    const complete = () => {
      const focus = tableFocus(view.state);
      if (owns(focus, target)) {
        const cell = cells[focus!.row][focus!.column];
        if (tableGridSelection(view.state))
          cell.dom.focus({ preventScroll: true });
        else cell.focus(focus!.anchor, focus!.head);
      } else view.focus();
    };
    toolbar = createTableToolbar(
      view,
      dom,
      () => target,
      options.onError,
      complete,
      options.tableAutoWrap,
    );
    dom.prepend(toolbar.bar);
    edgeDrag = createTableEdgeDrag(
      view,
      dom,
      () => target,
      options.onError,
      complete,
      focusAtPoint,
    );
    applyWrap();
  };
  validate(target);
  build();
  dom.addEventListener("keydown", moveSelectedTracks, true);
  const unsubscribeWrap = options.tableAutoWrap?.subscribe(() => {
    edgeDrag?.cancel();
    applyWrap();
  });
  return {
    dom,
    cell: (row, column) => cells[row][column],
    update(update) {
      toolbar?.update(update);
    },
    refresh(next) {
      if (!alive) return;
      validate(next);
      const previous = target.model.tables[target.table],
        source = next.model.tables[next.table];
      const focus = tableFocus(view.state);
      const oldOwns = owns(lastFocus, target),
        nextOwns = owns(focus, next);
      const addressChanged =
        oldOwns !== nextOwns ||
        (oldOwns &&
          nextOwns &&
          (lastFocus!.row !== focus!.row ||
            lastFocus!.column !== focus!.column));
      const changed =
        target.model !== next.model || target.table !== next.table;
      const editabilityChanged = readOnly !== view.state.readOnly;
      const ownedDOM =
        document.activeElement === dom ||
        cells.some((row) =>
          row.some((cell) => cell.dom.contains(document.activeElement)),
        ) ||
        (pendingActive !== null &&
          document.activeElement === pendingActive &&
          target.table === next.table &&
          oldOwns &&
          nextOwns);
      target = next;
      readOnly = view.state.readOnly;
      const oldFocus = lastFocus;
      lastFocus = focus;
      if (
        previous.rows.length !== source.rows.length ||
        previous.alignments.length !== source.alignments.length
      )
        build();
      else if (changed || editabilityChanged) {
        cells.forEach((row, rowIndex) =>
          row.forEach((cell, column) => {
            if (previous.alignments[column] !== source.alignments[column])
              cell.dom.parentElement!.style.textAlign =
                source.alignments[column] === "default"
                  ? "start"
                  : source.alignments[column];
            cell.refresh(target, rowIndex, column);
          }),
        );
      } else if (oldOwns && addressChanged) {
        cells[oldFocus!.row][oldFocus!.column].refresh(
          target,
          oldFocus!.row,
          oldFocus!.column,
        );
      }
      selection!.refresh();
      drag!.refresh();
      keyboard!.refresh();
      toolbar!.refresh();
      edgeDrag!.refresh();
      if (!changed && !editabilityChanged && !addressChanged) return;
      const version = ++generation;
      pendingActive = null;
      if (!ownedDOM || !nextOwns) return;
      const expectedActive = document.activeElement;
      pendingActive = expectedActive;
      queueMicrotask(() => {
        if (!alive || version !== generation) return;
        pendingActive = null;
        if (tableGridSelection(view.state)) return;
        if (document.activeElement !== expectedActive) return;
        const currentFocus = tableFocus(view.state);
        if (!owns(currentFocus, target)) return;
        const input = cells[currentFocus!.row][currentFocus!.column];
        if (document.activeElement !== input.dom)
          input.focus(currentFocus!.anchor, currentFocus!.head);
      });
    },
    focus(row, column, anchor, head) {
      return alive && cells[row][column].focus(anchor, head);
    },
    destroy() {
      unsubscribeWrap?.();
      dom.removeEventListener("keydown", moveSelectedTracks, true);
      alive = false;
      generation++;
      pendingActive = null;
      release();
      dom.remove();
    },
  };
}
