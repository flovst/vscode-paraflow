import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { setTableFocus, tableFocus } from "./state";
import { EditorSelection } from "@codemirror/state";
import { tableCellSource } from "./sourceModel";
import { markdownTableCellView, focusMarkdownTable } from "./presentation";
import { selectTableCell, type TableTarget } from "./transaction";
import { tableContext } from "./context";
import { resolveTableBlock } from "./blockOwner";
import { tableBlockBodyExit, tableBodyExit } from "./bodyExit";
import { htmlTableContext } from "./htmlContext";
import { exitMarkdownTable } from "./navigation";
import {
  tablePresentationVisible,
  tableVisibleInContainers,
} from "./presentationState";
import { setTableExit, tableExit } from "./exitState";
import { focusTableMargin } from "./rootCaret";

const entries = new WeakMap<
  EditorView,
  (tableFrom: number, direction: -1 | 1, x?: number) => boolean
>();

function trailingGapLine(view: EditorView, event: MouseEvent) {
  const target = event.target as HTMLElement | null;
  const row = target?.closest(".cm-line");
  const tableBlock = target?.closest(
    ".paraflow-html-table, .paraflow-table-block",
  );
  const gap = row ?? tableBlock?.nextElementSibling;
  if (
    gap?.parentElement !== view.contentDOM ||
    !gap.matches(
      ".paraflow-paragraph-gap-head, .paraflow-list-blank-gap-head",
    )
  )
    return null;
  const bounds = gap.getBoundingClientRect();
  if (event.clientY < bounds.top || event.clientY >= bounds.bottom) return null;
  return view.state.doc.lineAt(view.posAtDOM(gap));
}

function htmlTrailingGapBody(view: EditorView, lineNumber: number) {
  const { state } = view;
  const entry = htmlTableContext(state)?.tables.find(
    (entry) =>
      entry.kind === "table" &&
      state.doc.lineAt(entry.table.syntax.to).number + 1 === lineNumber &&
      tableVisibleInContainers(state, entry.table.syntax),
  );
  if (!entry) return null;
  const owner = resolveTableBlock(state, entry.table.syntax.from)!;
  const exit = tableBlockBodyExit(state, owner, 1);
  return exit?.kind === "body" ? exit.position : null;
}

export function focusMarkdownTableEntry(
  view: EditorView,
  tableFrom: number,
  direction: -1 | 1,
  x?: number,
): boolean {
  return entries.get(view)?.(tableFrom, direction, x) ?? false;
}

export function createTableSpatialNavigation() {
  const goals = new WeakMap<
    EditorView,
    { x: number; doc: EditorView["state"]["doc"]; head: number }
  >();
  const lifetimes = new WeakMap<
    EditorView,
    { alive: boolean; generation: number }
  >();
  const extension = ViewPlugin.define((view) => {
    const document = view.dom.ownerDocument!;
    const lifetime = { alive: true, generation: 0 };
    lifetimes.set(view, lifetime);
    entries.set(view, (tableFrom, direction, x) => {
      const model = tableContext(view.state)!,
        table = model.tables.findIndex(
          (table) => table.syntax.from === tableFrom,
        );
      return (
        table >= 0 &&
        tablePresentationVisible(view.state, table) &&
        enter({ model, table }, view, direction, x)
      );
    });
    let pointer: {
      id: number;
      doc: EditorView["state"]["doc"];
      anchor: number;
      x: number;
      y: number;
      dragging: boolean;
      margin: ReturnType<typeof focusTableMargin>;
    } | null = null;
    let boundaryRange: { selection: EditorView['state']['selection']; margin: NonNullable<ReturnType<typeof focusTableMargin>> } | null = null;
    const paintBoundaryRange = () => {
      const owned = boundaryRange;
      if (!owned) return;
      if (!owned.margin.block.isConnected || !view.state.selection.eq(owned.selection) || document.activeElement !== view.contentDOM) {
        boundaryRange = null;
        return;
      }
      const block = owned.margin.block, parent = block.parentNode!;
      const offset = Array.prototype.indexOf.call(parent.childNodes, block) + (owned.margin.after ? 1 : 0);
      const selection = document.getSelection();
      if (!selection?.focusNode || (selection.anchorNode === parent && selection.anchorOffset === offset)) return;
      // CM's deferred DOM selection pass seeks inline text and can skip the
      // starting block again. Preserve the equivalent visible block boundary.
      selection.setBaseAndExtent(parent, offset, selection.focusNode, selection.focusOffset);
    };
    const reset = () => goals.delete(view);
    const keydown = (event: KeyboardEvent) => {
      lifetime.generation++;
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") reset();
      rootKeyDown(event, view);
    };
    const pointerdown = (event: PointerEvent) => {
      lifetime.generation++;
      reset();
      pointer = null;
      boundaryRange = null;
      if (
        event.button !== 0 ||
        event.shiftKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        view.composing
      )
        return;
      const gap = trailingGapLine(view, event);
      const body = gap && htmlTrailingGapBody(view, gap.number);
      const margin = focusTableMargin(view, event);
      let anchor: number;
      if (margin) {
        anchor = margin.anchor;
      } else if (body !== null) {
        anchor = body;
        view.dispatch({
          selection: EditorSelection.cursor(body, 1),
          userEvent: "select.pointer",
        });
        view.focus();
      } else {
        const position =
          gap?.from ?? view.posAtCoords({ x: event.clientX, y: event.clientY });
        if (position === null) return;
        const line = view.state.doc.lineAt(position);
        if (!/^[ \t>]*$/.test(line.text)) return;
        if (
          line.number < view.state.doc.lines &&
          /^[ \t>]*$/.test(view.state.doc.line(line.number + 1).text)
        )
          return;
        const model = tableContext(view.state)!,
          table = model.tables.findIndex(
            (table, index) =>
              tablePresentationVisible(view.state, index) &&
              view.state.doc.lineAt(table.syntax.to).number + 1 === line.number,
          );
        if (table < 0 || !enter({ model, table }, view, -1, event.clientX))
          return;
        anchor = view.state.selection.main.head;
      }
      pointer = {
        id: event.pointerId,
        doc: view.state.doc,
        anchor,
        x: event.clientX,
        y: event.clientY,
        dragging: false,
        margin,
      };
      event.preventDefault();
      event.stopPropagation();
    };
    const mousedown = (event: MouseEvent) => {
      if (!pointer) return;
      // Gecko still delivers the compatibility mouse event after the handoff.
      event.preventDefault();
      event.stopPropagation();
    };
    const pointermove = (event: PointerEvent) => {
      if (!pointer || pointer.id !== event.pointerId) return;
      if (
        pointer.doc !== view.state.doc ||
        !view.dom.contains(document.activeElement)
      ) {
        pointer = null;
        return;
      }
      if (
        !pointer.dragging &&
        Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) <= 3
      )
        return;
      const head = view.posAtCoords({ x: event.clientX, y: event.clientY });
      if (head === null) return;
      const clear = setTableFocus.of(null),
        exit = setTableExit.of(null);
      const transaction = view.state.update({
        selection: EditorSelection.range(pointer.anchor, head),
        effects: [clear, exit],
        userEvent: "select.pointer",
      });
      if (
        !transaction.effects.includes(clear) ||
        !transaction.effects.includes(exit) ||
        transaction.newSelection.main.head !== head
      ) {
        pointer = null;
        return;
      }
      pointer.dragging = true;
      view.dispatch(transaction);
      view.focus();
      if (pointer.margin?.block.isConnected && pointer.anchor !== head) {
        // CM normally seeks an inline text node and skips the block widget at
        // a range endpoint. A margin drag owns the actual table boundary.
        const block = pointer.margin.block, parent = block.parentNode!;
        const anchorDOM = { node: parent, offset: Array.prototype.indexOf.call(parent.childNodes, block) + (pointer.margin.after ? 1 : 0) };
        const headDOM = view.domAtPos(head, head > pointer.anchor ? -1 : 1);
        boundaryRange = { selection: view.state.selection, margin: pointer.margin };
        document.getSelection()?.setBaseAndExtent(anchorDOM.node, anchorDOM.offset, headDOM.node, headDOM.offset);
      }
      event.preventDefault();
    };
    const pointerup = () => {
      pointer = null;
    };
    view.dom.addEventListener("pointerdown", pointerdown, {
      capture: true,
      passive: false,
    });
    view.dom.addEventListener("mousedown", mousedown, {
      capture: true,
      passive: false,
    });
    view.dom.addEventListener("keydown", keydown, true);
    document.addEventListener("pointermove", pointermove, {
      capture: true,
      passive: false,
    });
    document.addEventListener("pointerup", pointerup, true);
    document.addEventListener("pointercancel", pointerup, true);
    document.addEventListener("selectionchange", paintBoundaryRange);
    return {
      update(update: ViewUpdate) {
        if (update.docChanged) lifetime.generation++;
        if (update.docChanged || (boundaryRange && !view.state.selection.eq(boundaryRange.selection))) boundaryRange = null;
      },
      destroy() {
        lifetime.alive = false;
        lifetime.generation++;
        entries.delete(view);
        view.dom.removeEventListener("pointerdown", pointerdown, true);
        view.dom.removeEventListener("mousedown", mousedown, true);
        view.dom.removeEventListener("keydown", keydown, true);
        document.removeEventListener("pointermove", pointermove, true);
        document.removeEventListener("pointerup", pointerup, true);
        document.removeEventListener("pointercancel", pointerup, true);
        document.removeEventListener("selectionchange", paintBoundaryRange);
        boundaryRange = null;
        pointer = null;
        reset();
      },
    };
  });
  function onKeyDown(
    event: KeyboardEvent,
    view: EditorView,
    target: TableTarget,
    row: number,
    column: number,
  ): boolean {
    if (
      event.shiftKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.isComposing
    )
      return false;
    const focus = tableFocus(view.state)!;
    if (focus.anchor !== focus.head) return false;
    const table = target.model.tables[target.table];
    const vertical = event.key === "ArrowUp" || event.key === "ArrowDown";
    if (!vertical && event.key !== "ArrowLeft" && event.key !== "ArrowRight")
      return false;
    const direction =
      event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 1;
    let handled = false;
    if (vertical) {
      const input = markdownTableCellView(view, target.table, row, column)!;
      const caret = input.caretRect();
      if (!caret) return false;
      const goal = goals.get(view);
      const x =
        goal?.doc === view.state.doc &&
        goal.head === view.state.selection.main.head
          ? goal.x
          : caret.left;
      const moved = input.moveVertically(direction, x);
      handled = moved !== "edge";
      if (
        moved === "edge" &&
        row + direction >= 0 &&
        row + direction < table.rows.length
      ) {
        const nextRow = row + direction;
        const nextColumn = closestColumn(view, target, nextRow, x);
        const next = markdownTableCellView(
          view,
          target.table,
          nextRow,
          nextColumn,
        )!;
        next.focusAtEdge(x, direction);
        handled = true;
      } else if (moved === "edge") {
        const adjacent = adjacentTable(view, target, direction);
        handled = adjacent
          ? enter(adjacent, view, direction, x)
          : exitMarkdownTable(view, target, direction, x);
      }
      goals.set(view, {
        x,
        doc: view.state.doc,
        head: view.state.selection.main.head,
      });
    } else {
      const length = tableCellSource(
        target.model,
        target.table,
        row,
        column,
      ).length;
      if (focus.head !== (direction > 0 ? length : 0)) return false;
      const index = row * table.alignments.length + column + direction;
      if (index >= 0 && index < table.rows.length * table.alignments.length) {
        const nextRow = Math.floor(index / table.alignments.length),
          nextColumn = index % table.alignments.length;
        const offset =
          direction > 0
            ? 0
            : tableCellSource(target.model, target.table, nextRow, nextColumn)
                .length;
        focusMarkdownTable(
          view,
          target.table,
          nextRow,
          nextColumn,
          offset,
          offset,
        );
        handled = true;
      } else {
        const adjacent = adjacentTable(view, target, direction);
        handled = adjacent
          ? enter(adjacent, view, direction)
          : exitMarkdownTable(view, target, direction);
      }
    }
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
    return handled;
  }
  function enter(
    target: TableTarget,
    view: EditorView,
    direction: -1 | 1,
    x?: number,
  ): boolean {
    const table = target.model.tables[target.table],
      row = direction > 0 ? 0 : table.rows.length - 1;
    if (!markdownTableCellView(view, target.table, row, 0)) {
      const column =
        x === undefined && direction < 0 ? table.alignments.length - 1 : 0;
      const offset =
        direction > 0
          ? 0
          : tableCellSource(target.model, target.table, row, column).length;
      if (!selectTableCell(view, target, row, column, offset, offset))
        return false;
      const expectedFocus = tableFocus(view.state),
        active = view.dom.ownerDocument!.activeElement;
      const lifetime = lifetimes.get(view)!,
        generation = ++lifetime.generation;
      view.dispatch({
        effects: EditorView.scrollIntoView(view.state.selection.main.head),
      });
      view.requestMeasure({
        read: () => null,
        write: () =>
          queueMicrotask(() => {
            if (
              !lifetime.alive ||
              lifetime.generation !== generation ||
              tableFocus(view.state) !== expectedFocus ||
              target.model !== tableContext(view.state) ||
              view.dom.ownerDocument!.activeElement !== active
            )
              return;
            if (markdownTableCellView(view, target.table, row, 0))
              enter(target, view, direction, x);
          }),
      });
      return true;
    }
    const column =
      x === undefined
        ? direction > 0
          ? 0
          : table.alignments.length - 1
        : closestColumn(view, target, row, x);
    const input = markdownTableCellView(view, target.table, row, column)!;
    if (x !== undefined) {
      if (!input.focusAtEdge(x, direction)) return false;
      goals.set(view, {
        x,
        doc: view.state.doc,
        head: view.state.selection.main.head,
      });
      return true;
    }
    const offset =
      direction > 0
        ? 0
        : tableCellSource(target.model, target.table, row, column).length;
    return (
      offset !== null &&
      focusMarkdownTable(view, target.table, row, column, offset, offset)
    );
  }
  // Walk visible block boundaries in document order. A separator shared
  // by adjacent tables belongs to the following block's start.
  function extendOverTable(view: EditorView, down: boolean) {
    const { state } = view, { doc } = state;
    const range = state.selection.main;
    const head = range.head;
    const blocks = [
      ...(tableContext(state)?.tables.flatMap((t, i) => tablePresentationVisible(state, i) ? [t.syntax] : []) ?? []),
      ...(htmlTableContext(state)?.tables.flatMap(t => t.kind === "table" && tableVisibleInContainers(state, t.table.syntax) ? [t.table.syntax] : []) ?? []),
    ].sort((a,b) => a.from - b.from);
    for (const block of blocks) {
      const start = doc.lineAt(block.from), end = doc.lineAt(block.to);
      const before = start.number > 1 ? doc.line(start.number - 1) : null;
      const after = end.number < doc.lines ? doc.line(end.number + 1) : null;
      const prev = before && !before.length && before.number > 1 ? doc.line(before.number - 1) : before;
      const next = after && !after.length && after.number < doc.lines ? doc.line(after.number + 1) : after;
      let to: number | undefined;
      if (down && head >= start.from && head <= end.to) to = next?.from ?? end.to;
      else if (!down && next && head >= next.from && head <= next.to) {
        if (head > next.from && view.moveVertically(range, false).head >= next.from) continue;
        to = head > next.from ? next.from : start.from;
      } else if (down && prev && head >= prev.from && head <= prev.to) {
        if (head < prev.to && view.moveVertically(range, true).head <= prev.to) continue;
        to = head < prev.to ? prev.to : start.from;
      } else if (!down && head >= start.from && head <= end.to) to = head > start.from ? start.from : prev?.to;
      if (to === undefined || to === head) continue;
      view.dispatch({selection: EditorSelection.range(range.anchor, to), userEvent: "select", scrollIntoView: true});
      return true;
    }
    return false;
  }
  function rootKeyDown(event: KeyboardEvent, view: EditorView) {
    if (event.shiftKey && !event.defaultPrevented && !event.ctrlKey && !event.metaKey && !event.altKey &&
        !event.isComposing && !view.composing && event.target === view.contentDOM &&
        (event.key === "ArrowUp" || event.key === "ArrowDown") &&
        extendOverTable(view, event.key === "ArrowDown")) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (
      event.defaultPrevented ||
      event.shiftKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.isComposing ||
      view.composing ||
      tableFocus(view.state)
    )
      return;
    const vertical = event.key === "ArrowUp" || event.key === "ArrowDown";
    if (!vertical && event.key !== "ArrowLeft" && event.key !== "ArrowRight")
      return;
    const direction =
      event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 1;
    const exit = tableExit(view.state);
    const active = view.dom.ownerDocument!.activeElement;
    if (
      exit &&
      active?.classList.contains("paraflow-table-exit-input") &&
      view.dom.contains(active)
    ) {
      if (resolveTableBlock(view.state, exit.tableFrom)?.kind !== "markdown")
        return;
      event.preventDefault();
      event.stopPropagation();
      if (direction !== exit.direction) {
        const model = tableContext(view.state)!,
          table = model.tables.findIndex(
            (table) => table.syntax.from === exit.tableFrom,
          );
        const goal = goals.get(view),
          x = goal?.x ?? active.getBoundingClientRect().left;
        enter({ model, table }, view, direction, vertical ? x : undefined);
      }
      return;
    }
    if (active !== view.contentDOM || !view.state.selection.main.empty) return;
    const head = view.state.selection.main.head,
      model = tableContext(view.state)!;
    for (let table = 0; table < model.tables.length; table++) {
      if (!tablePresentationVisible(view.state, table)) continue;
      const target = { model, table },
        source = model.tables[table];
      if (direction > 0 ? head >= source.syntax.from : head <= source.syntax.to)
        continue;
      const body = tableBodyExit(view.state, target, direction > 0 ? -1 : 1);
      if (body?.kind !== "body") continue;
      const caret = view.coordsAtPos(head, head === body.title?.to ? -1 : 1);
      if (!caret) continue;
      if (vertical) {
        // A pointer can place the caret on the real source blank line next to
        // a table. Enter the table from that line too, instead of letting CM
        // skip the atomic table widget and land in the following block.
        const line = view.state.doc.lineAt(head);
        const tableLine = view.state.doc.lineAt(direction > 0 ? source.syntax.from : source.syntax.to);
        const adjacentBlank = /^[ \t]*$/.test(line.text) && line.number === tableLine.number - direction;
        const edge = view.coordsAtPos(
          body.position,
          body.position === body.title?.to ? -1 : 1,
        );
        if (
          !adjacentBlank && (!edge ||
          view.state.doc.lineAt(body.position).number !==
            view.state.doc.lineAt(head).number ||
          Math.abs(edge.top - caret.top) > (caret.bottom - caret.top) / 2)
        )
          continue;
      } else if (head !== body.position) continue;
      const goal = goals.get(view);
      const x =
        goal?.doc === view.state.doc && goal.head === head
          ? goal.x
          : caret.left;
      if (enter(target, view, direction, vertical ? x : undefined)) {
        goals.set(view, {
          x,
          doc: view.state.doc,
          head: view.state.selection.main.head,
        });
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
  }
  return { extension, onKeyDown };
}

function adjacentTable(
  view: EditorView,
  target: TableTarget,
  direction: -1 | 1,
): TableTarget | null {
  const index = target.table + direction,
    tables = target.model.tables;
  if (
    index < 0 ||
    index >= tables.length ||
    !tablePresentationVisible(view.state, index)
  )
    return null;
  const before = tables[Math.min(index, target.table)],
    after = tables[Math.max(index, target.table)];
  const gap = view.state.sliceDoc(
    view.state.doc.lineAt(before.syntax.to).to,
    view.state.doc.lineAt(after.syntax.from).from,
  );
  return /^[\s>]*$/.test(gap) ? { model: target.model, table: index } : null;
}

export function closestColumn(
  view: EditorView,
  target: TableTarget,
  row: number,
  x: number,
): number {
  let best = 0,
    distance = Infinity;
  for (
    let column = 0;
    column < target.model.tables[target.table].alignments.length;
    column++
  ) {
    const rect = markdownTableCellView(
      view,
      target.table,
      row,
      column,
    )!.dom.getBoundingClientRect();
    const next = Math.max(rect.left - x, 0, x - rect.right);
    if (next < distance) {
      best = column;
      distance = next;
    }
  }
  return best;
}
