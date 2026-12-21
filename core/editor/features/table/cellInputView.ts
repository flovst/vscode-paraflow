import { editorContentOptions } from "../../contentOptions";
import {
  createLinkGestureController,
  type EditorLinkRuntime,
  type LinkGestureHit,
} from "../../links/interaction";
import { sourceLinkAt, type SourceLink } from "../../links/sourceModel";
import type { EditorView } from "@codemirror/view";
import type { LivePreviewDependencies } from "../../livePreview";
import type { TableTarget } from "./transaction";
import {
  dispatchTableChanges,
  runTableHistory,
  selectTableCell,
} from "./transaction";
import {
  createTableCellProjection,
  describeTableCell,
  type TableCellProjection,
} from "./cellProjection";
import { planTableCellInput } from "./cellInput";
import { tableContext } from "./context";
import { tableFocus, tableGridSelection } from "./state";
import { tableCellSource } from "./sourceModel";
import { tableCellEdgePoint, tableCellNextLinePoint } from "./cellGeometry";
import { tableCellPointerOffset } from "./cellPointer";
import { EDITOR_INPUT_RECOVER_EVENT } from "../../inputHandoff";

export interface TableCellInputView {
  readonly dom: HTMLElement;
  readonly composing: boolean;
  focus(anchor: number, head: number): boolean;
  focusAtPoint(x: number, y: number): boolean;
  moveHorizontally(direction: -1 | 1, extend: boolean, word?: boolean): boolean;
  refresh(target: TableTarget, row: number, column: number): void;
  destroy(): void;
  caretRect(): DOMRect | null;
  moveVertically(
    direction: -1 | 1,
    x: number,
    extend?: boolean,
  ): "moved" | "edge" | "rejected";
  positionAtEdge(x: number, direction: -1 | 1): number | null;
  positionAtPoint(x: number, y: number): number | null;
  focusAtEdge(x: number, direction: -1 | 1): boolean;
}

export interface TableCellInputOptions {
  readonly links?: EditorLinkRuntime;
  readonly preview: LivePreviewDependencies;
  onEnter(): void;
  onKeyDown?(event: KeyboardEvent): void;
  onError(error: unknown): void;
}

export function createTableCellInputView(
  view: EditorView,
  target: TableTarget,
  row: number,
  column: number,
  options: TableCellInputOptions,
): TableCellInputView {
  const document = view.dom.ownerDocument!;
  const dom = document.createElement("div");
  dom.className = "paraflow-table-cell-input";
  dom.setAttribute("role", "textbox");
  dom.setAttribute("aria-multiline", "true");
  dom.tabIndex = 0;
  dom.style.whiteSpace = "pre-wrap";
  dom.style.minHeight = "1em";
  type Selection = { anchor: number; head: number };
  type Composition = {
    target: TableTarget;
    row: number;
    column: number;
    from: number;
    to: number;
    data: string;
  };
  let projection: TableCellProjection;
  let composition: Composition | null = null;
  let pointerHeld = false;
  let drawing = false;
  let visualAffinity: {
    model: TableTarget["model"];
    head: number;
    upstream: boolean;
  } | null = null;
  const current = () =>
    target.model === tableContext(view.state) &&
    target.model.source === view.state.doc;
  const cellFrom = () =>
    target.model.tables[target.table].rows[row].cells[column].body?.from ??
    target.model.tables[target.table].rows[row].syntax.to;
  const ownedFocus = () => {
    const focus = tableFocus(view.state);
    return focus?.tableFrom === target.model.tables[target.table].syntax.from &&
      focus.row === row &&
      focus.column === column
      ? focus
      : null;
  };
  const restoreSelection = () => {
    const focus = ownedFocus();
    if (!focus || document.activeElement !== dom) return;
    const anchor = projection.domPosition(cellFrom() + focus.anchor, 1);
    const head = projection.domPosition(cellFrom() + focus.head, 1);
    document
      .getSelection()!
      .setBaseAndExtent(anchor.node, anchor.offset, head.node, head.offset);
  };
  const draw = () => {
    drawing = true;
    projection?.destroy();
    if (!current()) {
      dom.replaceChildren();
      dom.setAttribute("contenteditable", "false");
      drawing = false;
      return;
    }
    const focus = ownedFocus();
    const from = cellFrom();
    projection = createTableCellProjection(
      document,
      view.state,
      target.table,
      row,
      column,
      focus
        ? [
            {
              from: from + Math.min(focus.anchor, focus.head),
              to: from + Math.max(focus.anchor, focus.head),
            },
          ]
        : [],
      options.preview,
      "literal",
    );
    dom.replaceChildren(projection.dom);
    dom.setAttribute(
      "contenteditable",
      String(
        !view.state.readOnly && target.model.tables[target.table].editable,
      ),
    );
    restoreSelection();
    drawing = false;
  };
  const sourcePosition = (node: Node, offset: number, association: -1 | 1) =>
    projection.sourcePosition(
      node === dom ? projection.dom : node,
      node === dom
        ? offset === 0
          ? 0
          : projection.dom.childNodes.length
        : offset,
      association,
    );
  const selection = (): Selection | null => {
    const value = document.getSelection();
    if (!value?.anchorNode || !value.focusNode) return null;
    const anchor = sourcePosition(value.anchorNode, value.anchorOffset, 1);
    const head = sourcePosition(value.focusNode, value.focusOffset, 1);
    return anchor === null || head === null
      ? null
      : { anchor: anchor - cellFrom(), head: head - cellFrom() };
  };
  const syncSelection = (value: Selection) => {
    const focus = ownedFocus();
    return (
      (focus?.anchor === value.anchor && focus.head === value.head) ||
      selectTableCell(view, target, row, column, value.anchor, value.head)
    );
  };
  const moveHorizontally = (
    direction: -1 | 1,
    extend: boolean,
    word = false,
  ): boolean => {
    if (composition || !current() || document.activeElement !== dom)
      return false;
    const before = selection();
    if (!before) return false;
    let after: Selection;
    if (!extend && !word && before.anchor !== before.head) {
      const edge =
        direction < 0
          ? Math.min(before.anchor, before.head)
          : Math.max(before.anchor, before.head);
      after = { anchor: edge, head: edge };
    } else {
      // Native key defaults focus Gecko's outer editing host. Selection.modify
      // keeps character/word and bidi movement in this cell's DOM projection.
      document
        .getSelection()!
        .modify(
          extend ? "extend" : "move",
          direction < 0 ? "left" : "right",
          word ? "word" : "character",
        );
      const moved = selection();
      const edge =
        direction < 0
          ? 0
          : tableCellSource(target.model, target.table, row, column).length;
      // Word movement and extended selections stop at this cell's source edge.
      after = moved ?? { anchor: extend ? before.anchor : edge, head: edge };
    }
    const accepted = syncSelection(after);
    draw();
    return accepted;
  };
  const caretRect = (): DOMRect | null => {
    const value = selection();
    if (document.activeElement !== dom || !value) return null;
    const native = document.getSelection()!;
    const endpoint = document.createRange();
    endpoint.setStart(native.focusNode!, native.focusOffset);
    endpoint.collapse(true);
    const rect = endpoint.getBoundingClientRect();
    if (
      native.focusNode?.nodeType === 3 &&
      native.focusOffset < native.focusNode.textContent!.length
    ) {
      const following = document.createRange();
      following.setStart(native.focusNode, native.focusOffset);
      following.setEnd(native.focusNode, native.focusOffset + 1);
      const glyph = following.getBoundingClientRect();
      // Collapsed Gecko ranges use upstream geometry at a soft wrap. Source carets
      // have downstream affinity, so measure the following glyph at that boundary.
      if (
        glyph.height &&
        glyph.top > rect.bottom &&
        !(
          visualAffinity?.model === target.model &&
          visualAffinity.head === value.head &&
          visualAffinity.upstream
        )
      ) {
        rect.x = glyph.left;
        rect.y = glyph.top;
        rect.width = 0;
        rect.height = glyph.height;
      }
    }
    return rect.height ? rect : dom.getBoundingClientRect();
  };
  const positionAtPoint = (x: number, y: number): number | null => {
    if (composition || !current()) return null;
    const hit = document.caretPositionFromPoint(x, y);
    if (!hit?.offsetNode) return null;
    const source = sourcePosition(hit.offsetNode, hit.offset, 1);
    return source === null ? null : source - cellFrom();
  };
  type LinkHit = LinkGestureHit & { link: SourceLink; token: object };
  const linkGesture =
    options.links &&
    createLinkGestureController<LinkHit>({
      root: dom,
      openOnPlainClick: () =>
        !view.state.facet(editorContentOptions).editLinksOnPlainClick,
      hit(event, phase) {
        const surface =
          phase === "press"
            ? (event.target as Node | null)
            : document.elementFromPoint(event.clientX, event.clientY);
        if (!surface || !dom.contains(surface)) return null;
        const caret = document.caretPositionFromPoint(
          event.clientX,
          event.clientY,
        );
        if (!caret?.offsetNode || !dom.contains(caret.offsetNode)) return null;
        const position = sourcePosition(caret.offsetNode, caret.offset, 1);
        if (position === null) return null;
        const index = options.links!.index(view.state);
        const link = sourceLinkAt(index, position);
        const body =
          target.model.tables[target.table].rows[row].cells[column].body;
        if (
          !link ||
          !body ||
          link.from < body.from ||
          link.to > body.to ||
          link.label.from < body.from ||
          link.label.to > body.to
        )
          return null;
        return {
          doc: view.state.doc,
          context: index,
          owner: dom,
          token: options.links!.token,
          kind: link.kind,
          from: link.from,
          to: link.to,
          destination: link.destination,
          link,
        };
      },
      isCurrent: (hit) =>
        current() &&
        dom.isConnected &&
        !tableGridSelection(view.state) &&
        options.links!.isActive() &&
        hit.token === options.links!.token &&
        hit.doc === view.state.doc &&
        hit.context === options.links!.index(view.state),
      isComposing: () => composition !== null || view.composing,
      ownsFocus: (node) =>
        node instanceof document.defaultView!.Node &&
        dom.contains(node as Node),
      onPress() {},
      open: (hit) => options.links!.openSource(hit.link),
    });
  const edgePoint = (x: number, direction: -1 | 1) => {
    const range = document.createRange();
    range.selectNodeContents(projection.dom);
    return tableCellEdgePoint(
      [...range.getClientRects()!],
      dom.getBoundingClientRect(),
      x,
      direction,
    );
  };
  const positionAtEdge = (x: number, direction: -1 | 1): number | null => {
    if (!current()) return null;
    if (!tableCellSource(target.model, target.table, row, column).length)
      return 0;
    const point = edgePoint(x, direction);
    return positionAtPoint(point.x, point.y);
  };
  const rememberAffinity = (offset: number, y: number) => {
    const position = projection.domPosition(cellFrom() + offset, 1);
    const measured = document.createRange();
    measured.setStart(position.node, position.offset);
    measured.collapse(true);
    const box = measured.getBoundingClientRect();
    visualAffinity = {
      model: target.model,
      head: offset,
      upstream: Math.abs((box.top + box.bottom) / 2 - y) < box.height / 2,
    };
  };
  const moveVertically = (
    direction: -1 | 1,
    x: number,
    extend = false,
  ): "moved" | "edge" | "rejected" => {
    if (composition || !current()) return "rejected";
    const before = selection(),
      rect = caretRect();
    if (!before || !rect || (!extend && before.anchor !== before.head))
      return "rejected";
    const range = document.createRange();
    range.selectNodeContents(projection.dom);
    // Gecko's line movement can report the preceding line's rect at a wrap boundary.
    const point = tableCellNextLinePoint(
      [...range.getClientRects()!],
      dom.getBoundingClientRect(),
      rect,
      x,
      direction,
    );
    if (!point) return "edge";
    const offset = positionAtPoint(point.x, point.y);
    if (offset === null) return "edge";
    const accepted = syncSelection({
      anchor: extend ? before.anchor : offset,
      head: offset,
    });
    if (accepted) rememberAffinity(offset, point.y);
    draw();
    return accepted ? "moved" : "rejected";
  };
  const apply = (
    range: { from: number; to: number },
    text: string,
    userEvent: string,
    original: Composition | null = null,
  ) => {
    const address = original ?? { target, row, column };
    const plan = planTableCellInput(
      address.target.model,
      address.target.table,
      address.row,
      address.column,
      range.from,
      range.to,
      text,
    );
    const previous = projection;
    const accepted =
      plan !== null &&
      dispatchTableChanges(
        view,
        address.target,
        plan.changes,
        {
          row: address.row,
          column: address.column,
          anchor: plan.offset,
          head: plan.offset,
        },
        userEvent,
      );
    if (accepted) {
      const model = tableContext(view.state)!;
      const table = model.tables.findIndex(
        (value) =>
          value.syntax.from ===
          address.target.model.tables[address.target.table].syntax.from,
      );
      if (table === -1) throw new Error("TABLE_CELL_INPUT_OWNER_LOST");
      target = { model, table };
    }
    // A committed edit normally refreshed this cell during view.dispatch.
    if (projection === previous) draw();
    return accepted;
  };
  const selectedRange = (event?: InputEvent) => {
    if (!current()) throw new Error("TABLE_CELL_INPUT_TARGET_STALE");
    const value = selection();
    if (!value) throw new Error("TABLE_CELL_INPUT_SELECTION_MISSING");
    syncSelection(value);
    const ranges = event?.getTargetRanges();
    if (ranges?.length) {
      if (ranges.length !== 1)
        throw new Error("TABLE_CELL_INPUT_MULTIPLE_RANGES");
      const range = ranges[0];
      const from = sourcePosition(range.startContainer, range.startOffset, 1);
      const to = sourcePosition(range.endContainer, range.endOffset, -1);
      if (from === null || to === null)
        throw new Error("TABLE_CELL_INPUT_RANGE_OUTSIDE");
      return { from: from - cellFrom(), to: to - cellFrom() };
    }
    return {
      from: Math.min(value.anchor, value.head),
      to: Math.max(value.anchor, value.head),
    };
  };
  const guard = (run: () => void) => {
    try {
      run();
    } catch (error) {
      options.onError(error);
      draw();
    }
  };
  const beforeinput = (rawEvent: Event) => {
    visualAffinity = null;
    const event = rawEvent as InputEvent;
    if (
      composition &&
      /^(?:insertText|insertCompositionText|deleteCompositionText|insertFromComposition)$/.test(
        event.inputType,
      )
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    if (composition) return;
    guard(() => {
      if (!current()) throw new Error("TABLE_CELL_INPUT_TARGET_STALE");
      if (event.inputType === "insertParagraph") {
        if (document.activeElement === dom && selection()) options.onEnter();
        return;
      }
      if (view.state.readOnly) return;
      if (
        event.inputType === "historyUndo" ||
        event.inputType === "historyRedo"
      ) {
        history(event.inputType === "historyRedo");
        return;
      }
      // Gecko's final composition input is already acknowledged at compositionend.
      if (event.inputType === "insertFromComposition") return;
      const range = selectedRange(event);
      if (
        event.inputType === "insertText" ||
        event.inputType === "insertReplacementText" ||
        event.inputType === "insertLineBreak"
      ) {
        apply(
          range,
          event.inputType === "insertLineBreak" ? "\n" : (event.data ?? ""),
          "input.type",
        );
        return;
      }
      if (
        /^delete(?:Content|Word)(?:Backward|Forward)$/.test(event.inputType)
      ) {
        const backward = event.inputType.endsWith("Backward");
        if (range.from === range.to) {
          const caret = cellFrom() + range.from;
          const focus = ownedFocus();
          const replacement = describeTableCell(
            view.state,
            target.table,
            row,
            column,
            focus
              ? [
                  {
                    from: cellFrom() + focus.anchor,
                    to: cellFrom() + focus.head,
                  },
                ]
              : [],
            options.preview,
            "literal",
          ).find(
            (item) =>
              (item.kind === "math" || item.kind === "image") &&
              (backward ? item.to === caret : item.from === caret),
          );
          if (replacement) {
            range.from = replacement.from - cellFrom();
            range.to = replacement.to - cellFrom();
          } else {
            const endpoint = projection.domPosition(caret, backward ? -1 : 1);
            const prefix = document.createRange();
            prefix.selectNodeContents(projection.dom);
            prefix.setEnd(endpoint.node, endpoint.offset);
            const visibleCaret = prefix.toString().length;
            const visible = projection.dom.textContent!;
            const segments = [
              ...new Intl.Segmenter(undefined, {
                granularity: event.inputType.includes("Word")
                  ? "word"
                  : "grapheme",
              }).segment(visible),
            ];
            const candidates = backward
              ? segments.filter((item) => item.index < visibleCaret).reverse()
              : segments.filter(
                  (item) => item.index + item.segment.length > visibleCaret,
                );
            const next = event.inputType.includes("Word")
              ? (candidates.find((item) => !/^\s+$/.test(item.segment)) ??
                candidates.at(-1))
              : candidates[0];
            if (next) {
              const cluster = event.inputType.includes("Word")
                ? [
                    ...new Intl.Segmenter(undefined, {
                      granularity: "grapheme",
                    }).segment(visible),
                  ].find(
                    (item) =>
                      item.index < visibleCaret &&
                      visibleCaret < item.index + item.segment.length,
                  )
                : next;
              const visibleFrom = backward
                ? next.index
                : (cluster?.index ?? visibleCaret);
              const visibleTo = backward
                ? cluster
                  ? cluster.index + cluster.segment.length
                  : visibleCaret
                : next.index + next.segment.length;
              const walker = document.createTreeWalker(projection.dom, 4);
              let offset = 0;
              while (walker.nextNode()) {
                const node = walker.currentNode;
                const end = offset + node.textContent!.length;
                if (visibleFrom >= offset && visibleFrom < end)
                  range.from =
                    sourcePosition(node, visibleFrom - offset, 1)! - cellFrom();
                if (visibleTo > offset && visibleTo <= end)
                  range.to =
                    sourcePosition(node, visibleTo - offset, -1)! - cellFrom();
                offset = end;
              }
            }
          }
        }
        apply(range, "", backward ? "delete.backward" : "delete.forward");
        return;
      }
      throw new Error(`TABLE_CELL_INPUT_UNSUPPORTED: ${event.inputType}`);
    });
  };
  const history = (forward: boolean) => {
    const from = target.model.tables[target.table].syntax.from;
    runTableHistory(view, forward);
    const model = tableContext(view.state)!;
    const table = model.tables.findIndex((value) => value.syntax.from === from);
    if (table !== -1) target = { model, table };
    draw();
  };
  const keydown = (event: KeyboardEvent) => {
    if (document.activeElement !== dom || !current()) return;
    if (
      event.key !== "ArrowUp" &&
      event.key !== "ArrowDown" &&
      event.key !== "Home" &&
      event.key !== "End"
    )
      visualAffinity = null;
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && (key === "z" || key === "y")) {
      event.preventDefault();
      event.stopPropagation();
      if (!composition && !event.isComposing && !view.state.readOnly)
        guard(() => history(key === "y" || event.shiftKey));
    } else if (
      (composition || event.isComposing) &&
      (event.key === "Enter" || event.key === "Tab")
    ) {
      if (event.key === "Tab") event.preventDefault();
      event.stopImmediatePropagation();
    } else if (
      (composition || event.isComposing) &&
      event.key.startsWith("Arrow")
    ) {
      event.stopPropagation();
    } else if (
      !composition &&
      !event.isComposing &&
      !view.composing &&
      !event.defaultPrevented &&
      !event.altKey &&
      (event.key === "Home" || event.key === "End")
    ) {
      // Gecko's native boundary commands escape this nested editing host.
      event.preventDefault();
      event.stopPropagation();
      guard(() => {
        const value = selection()!;
        let offset = 0;
        const length = tableCellSource(
          target.model,
          target.table,
          row,
          column,
        ).length;
        if (event.ctrlKey || event.metaKey) {
          offset = event.key === "Home" ? 0 : length;
          visualAffinity = null;
          if (
            syncSelection({
              anchor: event.shiftKey ? value.anchor : offset,
              head: offset,
            })
          )
            draw();
        } else if (length) {
          const rect = caretRect()!,
            bounds = dom.getBoundingClientRect();
          const y = (rect.top + rect.bottom) / 2;
          const x =
            event.key === "Home" ? bounds.left + 0.5 : bounds.right - 0.5;
          const hit = positionAtPoint(x, y);
          if (hit === null) throw new Error("TABLE_CELL_LINE_BOUNDARY_MISSING");
          offset = hit;
          if (
            syncSelection({
              anchor: event.shiftKey ? value.anchor : offset,
              head: offset,
            })
          ) {
            draw();
            rememberAffinity(offset, y);
          }
        } else if (syncSelection({ anchor: 0, head: 0 })) draw();
      });
    } else if (
      !composition &&
      !event.isComposing &&
      !event.defaultPrevented &&
      current() &&
      document.activeElement === dom &&
      options.onKeyDown
    )
      guard(() => {
        const value = selection();
        if (value && syncSelection(value)) {
          options.onKeyDown!(event);
          if (
            !event.defaultPrevented &&
            !view.composing &&
            !event.altKey &&
            (!event.shiftKey || event.ctrlKey || event.metaKey) &&
            (event.key === "ArrowLeft" || event.key === "ArrowRight")
          ) {
            event.preventDefault();
            event.stopPropagation();
            moveHorizontally(
              event.key === "ArrowLeft" ? -1 : 1,
              event.shiftKey,
              event.ctrlKey || event.metaKey,
            );
          }
        }
      });
  };
  const hostWindow = document.defaultView!;
  const captureBoundary = (event: KeyboardEvent) => {
    if (
      (event.ctrlKey || event.metaKey) &&
      !event.altKey &&
      /^Numpad[1467]$/.test(event.code) &&
      (event.key === "Home" ||
        event.key === "End" ||
        event.key === "ArrowLeft" ||
        event.key === "ArrowRight") &&
      event.target === dom
    )
      keydown(event);
  };
  hostWindow.addEventListener("keydown", captureBoundary, true);
  const compositionstart = () =>
    guard(() => {
      if (view.state.readOnly || !current()) return;
      const range = selectedRange();
      composition = { target, row, column, ...range, data: "" };
    });
  const compositionupdate = (event: CompositionEvent) => { if (composition) composition.data = event.data; };
  const recoverComposition = (event: Event) => {
    const original = composition;
    if (!original || !current()) return;
    guard(() => {
      composition = null;
      if (original.data && !apply(original, original.data, "input.compose", original)) {
        composition = original;
        return;
      }
      (event as CustomEvent<{ recovered: boolean }>).detail.recovered = true;
    });
  };
  const compositionend = (event: CompositionEvent) => {
    const original = composition;
    composition = null;
    guard(() => {
      if (original && event.data)
        apply(original, event.data, "input.compose", original);
      else draw();
    });
  };
  const input = () => {
    if (!composition) draw();
  };
  const paste = (event: ClipboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (composition || view.state.readOnly) return;
    guard(() => {
      const data = event.clipboardData;
      if (!data)
        throw new Error("Paste not applied: clipboard data is unavailable.");
      const type = ["text/plain", "text/markdown", "text/html"].find((type) =>
        data.types.includes(type),
      );
      if (!type)
        throw new Error(
          "Paste not applied: clipboard contains no supported text.",
        );
      apply(selectedRange(), data.getData(type), "input.paste");
    });
  };
  const clipboard = (event: ClipboardEvent) => {
    if (composition) {
      event.preventDefault();
      return;
    }
    const value = selection();
    if (!value || value.anchor === value.head) return;
    event.preventDefault();
    event.stopPropagation();
    guard(() => {
      if (!event.clipboardData)
        throw new Error("Copy not applied: clipboard data is unavailable.");
      const range = selectedRange();
      event.clipboardData.setData(
        "text/plain",
        tableCellSource(target.model, target.table, row, column).slice(
          range.from,
          range.to,
        ),
      );
      if (event.type === "cut" && !view.state.readOnly)
        apply(range, "", "delete.cut");
    });
  };
  const selectionchange = () => {
    if (drawing || composition || !current() || document.activeElement !== dom)
      return;
    const value = selection();
    if (!value) return;
    const before = ownedFocus();
    if (before?.anchor === value.anchor && before.head === value.head) return;
    if (syncSelection(value) && !pointerHeld) draw();
  };
  const pointerdown = () => {
    visualAffinity = null;
    pointerHeld = true;
  };
  const pointerup = () => {
    if (!pointerHeld) return;
    pointerHeld = false;
    selectionchange();
    if (!composition && selection()) draw();
  };
  const listeners = {
    beforeinput,
    input,
    keydown,
    compositionstart,
    compositionupdate,
    compositionend,
    [EDITOR_INPUT_RECOVER_EVENT]: recoverComposition,
    paste,
    copy: clipboard,
    cut: clipboard,
    pointerdown,
  };
  for (const [name, listener] of Object.entries(listeners))
    dom.addEventListener(name, listener as EventListener);
  document.addEventListener("selectionchange", selectionchange);
  document.addEventListener("pointerup", pointerup);
  document.addEventListener("pointercancel", pointerup);
  draw();
  const focus = (anchor: number, head: number): boolean => {
    if (!selectTableCell(view, target, row, column, anchor, head)) return false;
    visualAffinity = null;
    dom.focus({ preventScroll: true });
    draw();
    return true;
  };
  return {
    dom,
    get composing() {
      return composition !== null;
    },
    caretRect,
    moveHorizontally,
    moveVertically,
    positionAtEdge,
    positionAtPoint,
    focus,
    focusAtPoint(x, y) {
      if (view.state.readOnly || view.composing || composition || !current())
        return false;
      const length = tableCellSource(
        target.model,
        target.table,
        row,
        column,
      ).length;
      const offset = tableCellPointerOffset(dom, x, y, length, positionAtPoint);
      return focus(offset, offset);
    },
    focusAtEdge(x, direction) {
      if (!current()) return false;
      const offset = positionAtEdge(x, direction);
      if (offset === null || !focus(offset, offset)) return false;
      // Entering a token reveals its syntax. Hit-test that revealed layout too.
      const point = edgePoint(x, direction);
      const revealed = positionAtEdge(x, direction);
      if (revealed === null || !focus(revealed, revealed)) return false;
      rememberAffinity(revealed, point.y);
      return true;
    },
    refresh(next, nextRow, nextColumn) {
      if (
        target.model !== next.model ||
        target.table !== next.table ||
        row !== nextRow ||
        column !== nextColumn
      )
        linkGesture?.cancel();
      if (
        composition &&
        composition.target.model === next.model &&
        composition.target.table === next.table &&
        row === nextRow &&
        column === nextColumn
      )
        return;
      const wasComposing = composition !== null;
      composition = null;
      target = next;
      row = nextRow;
      column = nextColumn;
      const line = target.model.tables[target.table].rows[row];
      const body = line.cells[column].body;
      if (
        !wasComposing &&
        !ownedFocus() &&
        projection.dom.parentNode === dom &&
        projection.rebase(
          view.state,
          body?.from ?? line.syntax.to,
          body?.to ?? line.syntax.to,
        )
      )
        return;
      draw();
    },
    destroy() {
      linkGesture?.destroy();
      hostWindow.removeEventListener("keydown", captureBoundary, true);
      for (const [name, listener] of Object.entries(listeners))
        dom.removeEventListener(name, listener as EventListener);
      document.removeEventListener("selectionchange", selectionchange);
      document.removeEventListener("pointerup", pointerup);
      document.removeEventListener("pointercancel", pointerup);
      projection.destroy();
      dom.remove();
    },
  };
}


