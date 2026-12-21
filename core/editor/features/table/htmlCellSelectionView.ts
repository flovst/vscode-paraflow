import type { EditorView } from "@codemirror/view";
import { selectHtmlTableCell, type HtmlTableTarget } from "./htmlTransaction";
import type { HtmlTableCellProjection } from "./htmlCellProjection";
import {
  htmlCellSourcePosition,
  htmlCellTextPosition,
  type HtmlCellEditingModel,
} from "./htmlCellEditing";
import {
  htmlCellSelectionCuts,
  stabilizeHtmlCellSelection,
  type HtmlCellSelection,
  type HtmlCellSelectionEndpoint,
} from "./htmlCellSelection";
import type { HtmlTableCellInputRange } from "./htmlCellRangeInput";
import { htmlTableContext } from "./htmlContext";
import { htmlTableFocus } from "./htmlState";
import { htmlTableCellAt } from "./htmlGrid";
import { tableCellNextLinePoint } from "./cellGeometry";

type TargetRange = Pick<
  StaticRange,
  "startContainer" | "startOffset" | "endContainer" | "endOffset"
>;
type PreparedRange =
  | { kind: "ready"; range: HtmlTableCellInputRange }
  | { kind: "stabilized" }
  | { kind: "unavailable" };
type PreparedDeletion =
  | {
      kind: "ready";
      selection: HtmlCellSelection;
      range: HtmlTableCellInputRange;
    }
  | { kind: "stabilized" }
  | { kind: "unavailable" };
export interface HtmlCellSelectionView {
  restore(): boolean;
  invalidateUserIntent(direction: -1 | 1): void;
  read(): HtmlCellSelection | null;
  sync(): "unchanged" | "selected" | "rejected" | "outside";
  moveWithinCell(
    direction: "left" | "right" | "backward" | "forward",
    granularity: "character" | "word" | "line" | "paragraphboundary",
    extend: boolean,
  ): boolean;
  moveToLineBoundary(direction: -1 | 1, extend: boolean): boolean;
  moveToCellBoundary(direction: -1 | 1, extend: boolean): boolean;
  prepareRange(targetRanges?: readonly TargetRange[]): PreparedRange;
  prepareDeletion(targetRanges?: readonly TargetRange[]): PreparedDeletion;
  refresh(
    target: HtmlTableTarget,
    row: number,
    column: number,
    projection: HtmlTableCellProjection,
    model: HtmlCellEditingModel,
  ): boolean;
  destroy(): void;
}
interface NativeSelection {
  readonly anchorNode: Node;
  readonly anchorOffset: number;
  readonly headNode: Node;
  readonly headOffset: number;
}
export function createHtmlCellSelectionView(
  view: EditorView,
  target: HtmlTableTarget,
  row: number,
  column: number,
  projection: HtmlTableCellProjection,
  model: HtmlCellEditingModel,
): HtmlCellSelectionView {
  let destroyed = false,
    drawing = false,
    pointerHeld = false,
    navigating = false;
  // Keep the column relative to the cell and remeasure its confirmed wrap side.
  let verticalGoal: {
    x: number;
    width: number;
    font: string;
    lineHeight: string;
    side: -1 | 1 | null;
    native: NativeSelection;
    selection: HtmlCellSelection;
  } | null = null;
  let direction: -1 | 1 = 1;
  let provenance: {
    selection: HtmlCellSelection;
    native: NativeSelection;
    lineBoundary?: {
      direction: -1 | 1;
      interior: { node: Node; offset: number };
    };
  } | null = null;
  let address = cellAddress(target, row, column);
  let document = projection.dom.ownerDocument!;

  function cellAddress(next: HtmlTableTarget, r: number, c: number) {
    const entry = next.context.tables[next.table];
    if (entry.kind !== "table") throw Error("EDITOR_HTML_SELECTION_OPAQUE");
    return htmlTableCellAt(entry.content.grid, r, c);
  }
  function current(): boolean {
    return (
      !destroyed &&
      view.state.doc === target.context.source &&
      htmlTableContext(view.state) === target.context
    );
  }
  function ownedFocus() {
    const focus = htmlTableFocus(view.state);
    return current() &&
      focus?.tableFrom ===
        target.context.tables[target.table].table.syntax.from &&
      focus.row === address.row &&
      focus.column === address.column
      ? focus
      : null;
  }
  function matchesRoot(selection: HtmlCellSelection): boolean {
    const focus = ownedFocus();
    return (
      !!focus &&
      focus.anchor + model.cell.body.from === selection.anchor.raw &&
      focus.head + model.cell.body.from === selection.head.raw
    );
  }
  function native(): NativeSelection | null {
    const value = document.getSelection();
    return value?.anchorNode && value.focusNode
      ? {
          anchorNode: value.anchorNode,
          anchorOffset: value.anchorOffset,
          headNode: value.focusNode,
          headOffset: value.focusOffset,
        }
      : null;
  }
  function sameNative(a: NativeSelection, b: NativeSelection): boolean {
    return (
      a.anchorNode === b.anchorNode &&
      a.anchorOffset === b.anchorOffset &&
      a.headNode === b.headNode &&
      a.headOffset === b.headOffset
    );
  }
  function validProvenance(value: NativeSelection | null): boolean {
    return (
      !!provenance &&
      !!value &&
      matchesRoot(provenance.selection) &&
      sameNative(provenance.native, value)
    );
  }
  function rootSelection(): HtmlCellSelection | null {
    const focus = ownedFocus();
    if (!focus) return null;
    const collapsed = focus.anchor === focus.head;
    function endpoint(
      offset: number,
      association: -1 | 1,
    ): HtmlCellSelectionEndpoint {
      const raw = model.cell.body.from + offset;
      return {
        raw,
        index: htmlCellTextPosition(model, raw, association),
        association,
      };
    }
    const forward = focus.anchor <= focus.head;
    return {
      anchor: endpoint(focus.anchor, collapsed ? 1 : forward ? -1 : 1),
      head: endpoint(focus.head, collapsed ? 1 : forward ? 1 : -1),
      collapsed,
    };
  }
  function representsEndpoint(
    node: Node,
    offset: number,
    endpoint: HtmlCellSelectionEndpoint,
  ): boolean {
    const point = projection.domPosition(endpoint.raw, endpoint.association);
    return (
      (node === point.node && offset === point.offset) ||
      (projection.sourcePosition(node, offset, endpoint.association) ===
        endpoint.raw &&
        projection.textPosition(model, node, offset, endpoint.association) ===
          endpoint.index)
    );
  }
  function adjacentGlyph(endpoint: HtmlCellSelectionEndpoint, side: -1 | 1) {
    const cuts = htmlCellSelectionCuts(model);
    const adjacent = cuts[cuts.indexOf(endpoint.index) + side];
    if (adjacent === undefined) return null;
    const from = Math.min(adjacent, endpoint.index),
      to = Math.max(adjacent, endpoint.index);
    if (model.text.slice(from, to).includes("\n")) return null;
    const start = projection.domPosition(
      htmlCellSourcePosition(model, from, 1),
      1,
    );
    const end = projection.domPosition(
      htmlCellSourcePosition(model, to, -1),
      -1,
    );
    const range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    return {
      rect: range.getBoundingClientRect(),
      rects: [...range.getClientRects()!],
      interior: side > 0 ? end : start,
    };
  }
  function draw(selection: HtmlCellSelection): boolean {
    const displayed = native();
    const sameEndpoint = (
      node: Node,
      offset: number,
      endpoint: HtmlCellSelectionEndpoint,
    ) =>
      projection.sourcePosition(node, offset, endpoint.association) ===
        endpoint.raw &&
      projection.textPosition(model, node, offset, endpoint.association) ===
        endpoint.index;
    const retainNative =
      displayed &&
      document.getSelection()!.isCollapsed === selection.collapsed &&
      sameEndpoint(
        displayed.anchorNode,
        displayed.anchorOffset,
        selection.anchor,
      ) &&
      sameEndpoint(displayed.headNode, displayed.headOffset, selection.head);
    const lineBoundary = validProvenance(displayed)
      ? provenance!.lineBoundary
      : undefined;
    const anchor = projection.domPosition(
      selection.anchor.raw,
      selection.anchor.association,
    );
    const head = projection.domPosition(
      selection.head.raw,
      selection.head.association,
    );
    drawing = true;
    try {
      // Reassigning the same pair discards Gecko's visual side at a soft wrap.
      if (
        !retainNative &&
        (!displayed ||
          !sameNative(displayed, {
            anchorNode: anchor.node,
            anchorOffset: anchor.offset,
            headNode: head.node,
            headOffset: head.offset,
          }))
      )
        document
          .getSelection()!
          .setBaseAndExtent(anchor.node, anchor.offset, head.node, head.offset);
      // Browsers may normalize DOM endpoints; only the actual displayed pair is authoritative.
      provenance = { selection, native: native()!, lineBoundary };
    } finally {
      drawing = false;
    }
    return true;
  }
  function commit(selection: HtmlCellSelection): boolean {
    if (
      !selectHtmlTableCell(
        view,
        target,
        address.row,
        address.column,
        selection.anchor.raw - model.cell.body.from,
        selection.head.raw - model.cell.body.from,
      )
    )
      return false;
    draw(selection);
    return true;
  }
  function restore(): boolean {
    if (!current() || view.composing) return false;
    const value = native();
    const original = validProvenance(value)
      ? provenance!.selection
      : rootSelection();
    if (!original) return false;
    const stable = stabilizeHtmlCellSelection(model, original);
    return stable.changed ? commit(stable.selection) : draw(stable.selection);
  }
  function invalidateUserIntent(next: -1 | 1): void {
    provenance = null;
    direction = next;
  }
  function mapped(
    value: NativeSelection,
    forward: boolean,
    collapsed: boolean,
  ) {
    function endpoint(
      node: Node,
      offset: number,
      association: -1 | 1,
    ): HtmlCellSelectionEndpoint | null {
      const raw = projection.sourcePosition(node, offset, association);
      const index = projection.textPosition(model, node, offset, association);
      return raw === null || index === null
        ? null
        : { raw, index, association };
    }
    const anchor = endpoint(
      value.anchorNode,
      value.anchorOffset,
      collapsed ? direction : forward ? -1 : 1,
    );
    const head = collapsed
      ? anchor
      : endpoint(value.headNode, value.headOffset, forward ? 1 : -1);
    return anchor && head
      ? stabilizeHtmlCellSelection(model, { anchor, head, collapsed })
      : null;
  }
  function candidate() {
    if (!current() || view.composing) return null;
    const value = native();
    if (!value) return null;
    if (validProvenance(value))
      return { selection: provenance!.selection, changed: false };
    const selection = document.getSelection()!;
    if (!selection.rangeCount) return null;
    const range = selection.getRangeAt(0);
    return mapped(
      value,
      range.startContainer === value.anchorNode &&
        range.startOffset === value.anchorOffset,
      selection.isCollapsed,
    );
  }
  function sync(): "unchanged" | "selected" | "rejected" | "outside" {
    if (!current() || view.composing) return "rejected";
    const value = candidate();
    if (!value) return "outside";
    const before = view.state;
    if (!commit(value.selection)) {
      restore();
      return "rejected";
    }
    return view.state === before ? "unchanged" : "selected";
  }
  function moveWithinCell(
    next: "left" | "right" | "backward" | "forward",
    granularity: "character" | "word" | "line" | "paragraphboundary",
    extend: boolean,
  ): boolean {
    if (
      !current() ||
      view.composing ||
      document.activeElement !== projection.dom ||
      !candidate()
    )
      return false;
    const original = rootSelection();
    if (!original) return false;
    let before = native()!;
    const origin = projection.dom.getBoundingClientRect();
    const style = document.defaultView!.getComputedStyle(projection.dom)!;
    const goal =
      verticalGoal &&
      sameNative(before, verticalGoal.native) &&
      matchesRoot(verticalGoal.selection)
        ? verticalGoal
        : null;
    const sameLayout =
      goal?.width === origin.width &&
      goal.font === style.font &&
      goal.lineHeight === style.lineHeight;
    if (goal && !sameLayout) {
      verticalGoal = null;
      if (goal.side === null) {
        const anchor = projection.domPosition(
          original.anchor.raw,
          original.anchor.association,
        );
        const head = projection.domPosition(
          original.head.raw,
          original.head.association,
        );
        // A former interior point has no wrap-side authority; establish the source caret.
        drawing = true;
        try {
          document
            .getSelection()!
            .setBaseAndExtent(
              anchor.node,
              anchor.offset,
              head.node,
              head.offset,
            );
          before = native()!;
        } finally {
          drawing = false;
        }
      }
    }
    const range = document.createRange();
    range.setStart(before.headNode, before.headOffset);
    range.collapse(true);
    let caret = range.getBoundingClientRect();
    const boundary = validProvenance(before)
      ? provenance!.lineBoundary
      : undefined;
    const side = boundary
      ? boundary.direction < 0
        ? 1
        : -1
      : goal
        ? (goal.side ?? (sameLayout ? null : 1))
        : null;
    const glyph = side === null ? null : adjacentGlyph(original.head, side);
    if (glyph) {
      if (
        !caret.height ||
        glyph.rect.top >= caret.bottom ||
        glyph.rect.bottom <= caret.top
      ) {
        range.setStart(glyph.interior.node, glyph.interior.offset);
        range.collapse(true);
        const interior = range.getBoundingClientRect();
        // The interior caret identifies the opposite glyph edge in either direction of text.
        const edge =
          Math.abs(interior.left - glyph.rect.left) <
          Math.abs(interior.left - glyph.rect.right)
            ? glyph.rect.right
            : glyph.rect.left;
        caret = new document.defaultView!.DOMRect(
          edge,
          glyph.rect.top,
          0,
          glyph.rect.height,
        );
      }
    }
    // Selection.modify forgets the desired column after landing on a short line.
    const x =
      granularity === "line"
        ? goal && sameLayout
          ? origin.left + goal.x
          : caret.height
            ? caret.left
            : null
        : null;
    if (granularity !== "line") verticalGoal = null;
    let y: number | null = null;
    const retainAnchor =
      extend &&
      representsEndpoint(
        before.anchorNode,
        before.anchorOffset,
        original.anchor,
      );
    invalidateUserIntent(next === "left" || next === "backward" ? -1 : 1);
    drawing = true;
    try {
      document
        .getSelection()!
        .modify(extend ? "extend" : "move", next, granularity);
      const moved = native()!;
      const movedSelection = x !== null ? candidate()?.selection : null;
      if (x !== null && movedSelection) {
        range.setStart(moved.headNode, moved.headOffset);
        range.collapse(true);
        const line = range.getBoundingClientRect();
        const rects = [line];
        for (const side of [-1, 1] as const) {
          const glyph = adjacentGlyph(movedSelection.head, side);
          if (glyph) rects.push(...glyph.rects);
        }
        const bounds = projection.dom.getBoundingClientRect();
        const dx = bounds.left - origin.left,
          dy = bounds.top - origin.top;
        const point = tableCellNextLinePoint(
          rects,
          bounds,
          {
            left: caret.left + dx,
            right: caret.right + dx,
            top: caret.top + dy,
            bottom: caret.bottom + dy,
          },
          x + dx,
          next === "forward" ? 1 : -1,
        );
        y = point
          ? point.y - bounds.top
          : line.height
            ? (line.top + line.bottom) / 2 - bounds.top
            : null;
        if (point) {
          // Selection.modify scrolls after this handler; hit testing requires the target line inside the viewport now.
          const viewport = view.scrollDOM.getBoundingClientRect();
          const halfLine = line.height / 2;
          if (point.y < viewport.top + halfLine)
            view.scrollDOM.scrollTop += point.y - viewport.top - halfLine;
          else if (point.y > viewport.bottom - halfLine)
            view.scrollDOM.scrollTop += point.y - viewport.bottom + halfLine;
          const visible = projection.dom.getBoundingClientRect();
          const hit = document.caretPositionFromPoint(
            point.x + visible.left - bounds.left,
            point.y + visible.top - bounds.top,
          );
          if (
            hit?.offsetNode &&
            projection.sourcePosition(hit.offsetNode, hit.offset, 1) !== null &&
            !sameNative(moved, {
              anchorNode: extend ? before.anchorNode : hit.offsetNode,
              anchorOffset: extend ? before.anchorOffset : hit.offset,
              headNode: hit.offsetNode,
              headOffset: hit.offset,
            })
          )
            document
              .getSelection()!
              .setBaseAndExtent(
                extend ? before.anchorNode : hit.offsetNode,
                extend ? before.anchorOffset : hit.offset,
                hit.offsetNode,
                hit.offset,
              );
        }
      }
    } finally {
      drawing = false;
    }
    let value = candidate();
    if (!value) {
      const moved = native()!;
      const bounds = document.createRange();
      bounds.selectNodeContents(projection.dom);
      const side = bounds.comparePoint(moved.headNode, moved.headOffset);
      if (!side) {
        restore();
        return false;
      }
      const index = side < 0 ? 0 : model.text.length;
      const association = side < 0 ? 1 : -1;
      const head: HtmlCellSelectionEndpoint = {
        index,
        association,
        raw: htmlCellSourcePosition(model, index, association),
      };
      const anchor = extend ? original.anchor : head;
      value = {
        selection: { anchor, head, collapsed: anchor.raw === head.raw },
        changed: true,
      };
    }
    const selection = retainAnchor
      ? {
          anchor: original.anchor,
          head: value.selection.collapsed
            ? original.anchor
            : value.selection.head,
          collapsed: value.selection.collapsed,
        }
      : value.selection;
    // Selection.modify may cross the nested editing host at its visual edge.
    if (document.activeElement !== projection.dom)
      projection.dom.focus({ preventScroll: true });
    if (commit(selection)) {
      if (x !== null) {
        const bounds = projection.dom.getBoundingClientRect();
        let side: -1 | 1 | null = null;
        if (y !== null) {
          const line = y + bounds.top;
          const onLine = (side: -1 | 1) =>
            adjacentGlyph(selection.head, side)?.rects.some(
              (rect) => rect.top <= line && rect.bottom >= line,
            ) ?? false;
          const before = onLine(-1),
            after = onLine(1);
          if (before !== after) side = before ? -1 : 1;
        }
        verticalGoal = {
          x: x - origin.left,
          width: bounds.width,
          font: style.font,
          lineHeight: style.lineHeight,
          side,
          native: native()!,
          selection,
        };
      }
      return true;
    }
    restore();
    return false;
  }
  function moveToCellBoundary(next: -1 | 1, extend: boolean): boolean {
    if (
      !current() ||
      view.composing ||
      document.activeElement !== projection.dom
    )
      return false;
    const original = rootSelection();
    if (!original) return false;
    verticalGoal = null;
    const index = next < 0 ? 0 : model.text.length;
    const association = next < 0 ? 1 : -1;
    const head: HtmlCellSelectionEndpoint = {
      index,
      association,
      raw: htmlCellSourcePosition(model, index, association),
    };
    const anchor = extend ? original.anchor : head;
    invalidateUserIntent(next);
    return commit({ anchor, head, collapsed: anchor.raw === head.raw });
  }
  function moveToLineBoundary(next: -1 | 1, extend: boolean): boolean {
    if (
      !current() ||
      view.composing ||
      document.activeElement !== projection.dom ||
      !candidate()
    )
      return false;
    const original = rootSelection();
    if (!original) return false;
    verticalGoal = null;
    const before = native()!;
    const boundary = validProvenance(before)
      ? provenance!.lineBoundary
      : undefined;
    function rollback(): void {
      if (!restore() || !boundary || !matchesRoot(original!)) return;
      // DOM pairs cannot serialize Gecko's side of a shared wrap offset.
      // Replay the boundary from an interior grapheme, retaining the anchor.
      drawing = true;
      try {
        const selection = document.getSelection()!;
        selection.setBaseAndExtent(
          before.anchorNode,
          before.anchorOffset,
          boundary.interior.node,
          boundary.interior.offset,
        );
        selection.modify(
          "extend",
          boundary.direction < 0 ? "backward" : "forward",
          "lineboundary",
        );
        if (!sameNative(native()!, before))
          throw Error("EDITOR_HTML_LINE_BOUNDARY_RESTORE");
        provenance = {
          selection: original!,
          native: before,
          lineBoundary: boundary,
        };
      } finally {
        drawing = false;
      }
    }
    const retainAnchor =
      extend &&
      representsEndpoint(
        before.anchorNode,
        before.anchorOffset,
        original.anchor,
      );
    invalidateUserIntent(next);
    document
      .getSelection()!
      .modify(
        extend ? "extend" : "move",
        next < 0 ? "backward" : "forward",
        "lineboundary",
      );
    const value = candidate();
    if (!value) {
      rollback();
      return false;
    }
    const selection = retainAnchor
      ? {
          anchor: original.anchor,
          head: value.selection.collapsed
            ? original.anchor
            : value.selection.head,
          collapsed: value.selection.collapsed,
        }
      : value.selection;
    const moved = native()!;
    if (commit(selection)) {
      const cuts = htmlCellSelectionCuts(model);
      const interior = cuts[cuts.indexOf(selection.head.index) - next];
      if (
        !value.changed &&
        sameNative(moved, native()!) &&
        interior !== undefined &&
        !model.text
          .slice(
            Math.min(interior, selection.head.index),
            Math.max(interior, selection.head.index),
          )
          .includes("\n")
      ) {
        const association = next < 0 ? 1 : -1;
        provenance!.lineBoundary = {
          direction: next,
          interior: projection.domPosition(
            htmlCellSourcePosition(model, interior, association),
            association,
          ),
        };
      }
      return true;
    }
    rollback();
    return false;
  }
  function prepare(
    ranges: readonly TargetRange[] | undefined,
    deletion: boolean,
  ): PreparedDeletion {
    if (!current() || view.composing || (ranges && ranges.length > 1))
      return { kind: "unavailable" };
    let value;
    if (deletion) {
      if (ranges?.length) {
        const range = ranges[0];
        if (
          projection.textPosition(
            model,
            range.startContainer,
            range.startOffset,
            -1,
          ) === null ||
          projection.textPosition(
            model,
            range.endContainer,
            range.endOffset,
            1,
          ) === null
        )
          return { kind: "unavailable" };
      }
      value = candidate();
    } else if (ranges?.length) {
      const range = ranges[0],
        selection = document.getSelection();
      const displayed = selection?.rangeCount ? selection.getRangeAt(0) : null;
      const matches =
        displayed &&
        range.startContainer === displayed.startContainer &&
        range.startOffset === displayed.startOffset &&
        range.endContainer === displayed.endContainer &&
        range.endOffset === displayed.endOffset;
      value = matches
        ? candidate()
        : mapped(
            {
              anchorNode: range.startContainer,
              anchorOffset: range.startOffset,
              headNode: range.endContainer,
              headOffset: range.endOffset,
            },
            true,
            range.startContainer === range.endContainer &&
              range.startOffset === range.endOffset,
          );
    } else value = candidate();
    if (!value) return { kind: "unavailable" };
    if (value.changed) {
      if (!commit(value.selection)) {
        restore();
        return { kind: "unavailable" };
      }
      return { kind: "stabilized" };
    }
    const { anchor, head } = value.selection;
    const [start, end] =
      anchor.raw <= head.raw ? [anchor, head] : [head, anchor];
    return {
      kind: "ready",
      selection: value.selection,
      range: {
        from: start.raw,
        to: end.raw,
        start: start.index,
        end: end.index,
        fromAssociation: start.association,
        toAssociation: end.association,
      },
    };
  }
  function prepareRange(ranges?: readonly TargetRange[]): PreparedRange {
    const result = prepare(ranges, false);
    return result.kind === "ready"
      ? { kind: "ready", range: result.range }
      : result;
  }
  function pointerdown(): void {
    invalidateUserIntent(1);
    verticalGoal = null;
    pointerHeld = true;
  }
  function pointerup(): void {
    if (!pointerHeld) return;
    pointerHeld = false;
    sync();
  }
  function navigation(key: string): -1 | 1 | null {
    if (key === "ArrowLeft" || key === "Home") return -1;
    return [
      "ArrowRight",
      "End",
      "ArrowUp",
      "ArrowDown",
      "PageUp",
      "PageDown",
    ].includes(key)
      ? 1
      : null;
  }
  function keydown(event: KeyboardEvent): void {
    if (
      !["ArrowUp", "ArrowDown", "Shift", "Control", "Alt", "Meta"].includes(
        event.key,
      )
    )
      verticalGoal = null;
    if (
      (event.key === "Home" || event.key === "End") &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.isComposing &&
      !view.composing &&
      !event.defaultPrevented &&
      document.activeElement === projection.dom
    )
      return;
    const next = navigation(event.key);
    if (next !== null) {
      navigating = true;
      if (
        event.key.startsWith("Arrow") &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      )
        direction = next;
      else invalidateUserIntent(next);
    }
  }
  function keyup(event: KeyboardEvent): void {
    if (navigating && navigation(event.key) !== null) {
      navigating = false;
      sync();
    }
  }
  function selectionchange(): void {
    if (
      drawing ||
      pointerHeld ||
      !current() ||
      view.composing ||
      validProvenance(native())
    )
      return;
    sync();
  }
  function listen(add: boolean): void {
    const method = add ? "addEventListener" : "removeEventListener";
    const cell = projection.dom;
    if (add) {
      cell.addEventListener("pointerdown", pointerdown);
      cell.addEventListener("keydown", keydown);
      cell.addEventListener("keyup", keyup);
    } else {
      cell.removeEventListener("pointerdown", pointerdown);
      cell.removeEventListener("keydown", keydown);
      cell.removeEventListener("keyup", keyup);
    }
    document[method]("pointerup", pointerup);
    document[method]("pointercancel", pointerup);
    document[method]("selectionchange", selectionchange);
  }
  listen(true);
  return {
    restore,
    invalidateUserIntent,
    read: () => candidate()?.selection ?? null,
    sync,
    moveWithinCell,
    moveToLineBoundary,
    moveToCellBoundary,
    prepareRange,
    prepareDeletion: (ranges) => prepare(ranges, true),
    refresh(nextTarget, nextRow, nextColumn, nextProjection, nextModel) {
      if (destroyed) return false;
      const nextAddress = cellAddress(nextTarget, nextRow, nextColumn);
      const retained =
        nextTarget.context === target.context &&
        nextTarget.table === target.table &&
        nextAddress.row === address.row &&
        nextAddress.column === address.column &&
        validProvenance(native())
          ? provenance!.selection
          : null;
      listen(false);
      provenance = null;
      pointerHeld = false;
      navigating = false;
      verticalGoal = null;
      target = nextTarget;
      address = nextAddress;
      projection = nextProjection;
      model = nextModel;
      document = projection.dom.ownerDocument!;
      direction = 1;
      listen(true);
      return current() && !view.composing
        ? retained
          ? draw(retained)
          : restore()
        : false;
    },
    destroy() {
      if (destroyed) return;
      listen(false);
      destroyed = true;
      provenance = null;
      pointerHeld = false;
      navigating = false;
      verticalGoal = null;
    },
  };
}
