import { editorContentOptions } from "../../contentOptions";
import {
  createLinkGestureController,
  type EditorLinkRuntime,
  type LinkGestureHit,
} from "../../links/interaction";
import type { PreviewTarget } from "../../../preview/markdownRenderer";
import type { EditorView, ViewUpdate } from "@codemirror/view";
import type { EditorState, EditorSelection } from "@codemirror/state";
import {
  runHtmlTableCellRangeInput,
  runHtmlTableCellJoin,
  selectHtmlTableCell,
  type HtmlTableTarget,
  type HtmlTableCellInputKind,
} from "./htmlTransaction";
import {
  createHtmlTableCellProjection,
  type HtmlTableCellProjection,
} from "./htmlCellProjection";
import { buildHtmlCellEditingModel } from "./htmlCellEditing";
import { resolveHtmlCellDeletion } from "./htmlCellDeletion";
import {
  createHtmlCellSelectionView,
  type HtmlCellSelectionView,
} from "./htmlCellSelectionView";
import { htmlTableContext } from "./htmlContext";
import { htmlTableCellAt } from "./htmlGrid";
import { runTableHistory } from "./transaction";
import { htmlTableFocus, htmlTableGridSelection } from "./htmlState";
import type { HtmlTableFocus } from "./htmlEffects";
import type { HtmlTableCellInputRange } from "./htmlCellRangeInput";
import { EDITOR_INPUT_HANDOFF_EVENT, EDITOR_INPUT_RECOVER_EVENT } from "../../inputHandoff";
import { tableCellPointerOffset } from "./cellPointer";
export interface HtmlCellInputView {
  readonly dom: HTMLElement;
  readonly composing: boolean;
  focus(anchor: number, head: number): boolean;
  positionAtPoint(x: number, y: number): number | null;
  focusAtPoint(x: number, y: number): boolean;
  update(update: ViewUpdate): void;
  refresh(
    target: HtmlTableTarget,
    row: number,
    column: number,
    restoreFocus?: boolean,
  ): void;
  destroy(): void;
}
export interface HtmlCellInputOptions {
  readonly links?: EditorLinkRuntime;
  onError(error: unknown): void;
}
export function createHtmlCellInputView(
  view: EditorView,
  target: HtmlTableTarget,
  row: number,
  column: number,
  options: HtmlCellInputOptions,
): HtmlCellInputView {
  const document = view.dom.ownerDocument!,
    dom = document.createElement("div");
  dom.contentEditable = "false";
  let projection: HtmlTableCellProjection | null = null;
  let selection: HtmlCellSelectionView | null = null;
  let readOnly = view.state.readOnly;
  let destroyed = false,
    replacing = false,
    ownCommand = 0,
    job = 0,
    focusSuppressionVersion = 0;
  let retarget = false;
  interface Lease {
    target: HtmlTableTarget;
    range: HtmlTableCellInputRange;
    focus: HtmlTableFocus;
    selection: EditorSelection;
  }
  interface Composition {
    origin: HTMLElement;
    lease: Lease | null;
    end(event: Event): void;
    recover(event: Event): void;
    handoff: boolean;
    data: string;
    preserved: string;
  }
  let composition: Composition | null = null;
  function current() {
    return (
      !destroyed &&
      view.state.doc === target.context.source &&
      htmlTableContext(view.state) === target.context
    );
  }
  type LinkHit = LinkGestureHit & { target: PreviewTarget; token: object };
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
        if (!surface || !projection?.dom.contains(surface)) return null;
        const link = projection.linkAt(surface);
        return link
          ? {
              doc: view.state.doc,
              context: target.context,
              owner: dom,
              token: options.links!.token,
              kind: "html",
              from: link.from,
              to: link.to,
              destination: link.target,
              target: link.target,
            }
          : null;
      },
      isCurrent: (hit) =>
        current() &&
        dom.isConnected &&
        !!projection?.dom.isConnected &&
        !htmlTableGridSelection(view.state) &&
        options.links!.isActive() &&
        hit.token === options.links!.token &&
        hit.doc === view.state.doc &&
        hit.context === target.context,
      isComposing: () => composition !== null || view.composing,
      ownsFocus: (node) =>
        node instanceof document.defaultView!.Node &&
        dom.contains(node as Node),
      onPress() {},
      open: (hit) => options.links!.openTarget(hit.target),
    });
  function active() {
    return !!projection && document.activeElement === projection.dom;
  }
  function authority(state: EditorState, lease: Lease) {
    const focus = htmlTableFocus(state),
      before = lease.focus;
    return (
      state.doc === lease.target.context.source &&
      htmlTableContext(state) === lease.target.context &&
      !state.readOnly &&
      focus?.tableFrom === before.tableFrom &&
      focus.row === before.row &&
      focus.column === before.column &&
      focus.anchor === before.anchor &&
      focus.head === before.head &&
      state.selection.eq(lease.selection, true)
    );
  }
  function invalidate() {
    if (!composition) return;
    composition.lease = null;
    selection?.destroy();
    selection = null;
    if (projection) projection.dom.contentEditable = "false";
  }
  function readable(event: Event) {
    return (
      current() &&
      dom.isConnected &&
      !!projection?.dom.isConnected &&
      active() &&
      !!event.target &&
      projection.dom.contains(event.target as Node)
    );
  }
  function writable(event: Event) {
    return !view.state.readOnly && readable(event);
  }
  function compositionWritable(event: Event, life: Composition) {
    return (
      writable(event) ||
      (life.handoff &&
        current() &&
        !view.state.readOnly &&
        projection?.dom === life.origin &&
        life.origin.isConnected &&
        life.origin.contains(event.target as Node))
    );
  }
  function clear() {
    selection?.destroy();
    selection = null;
    projection?.destroy();
    projection?.dom.remove();
    projection = null;
  }
  function render(
    next: HtmlTableTarget,
    r: number,
    c: number,
    restoreFocus = false,
    allowFocus = true,
  ) {
    if (destroyed) return;
    if (
      target.context !== next.context ||
      target.table !== next.table ||
      row !== r ||
      column !== c
    )
      linkGesture?.cancel();
    job++;
    const focused = allowFocus && !composition && (restoreFocus || active()),
      old = projection;
    target = next;
    const entry = target.context.tables[target.table];
    if (entry.kind !== "table") throw Error("EDITOR_HTML_INPUT_OPAQUE");
    const address = htmlTableCellAt(entry.content.grid, r, c);
    row = address.row;
    column = address.column;
    if (!current()) {
      clear();
      return;
    }
    const nextProjection = createHtmlTableCellProjection(
      document,
      view.state,
      target.table,
      row,
      column,
    )!;
    const model = buildHtmlCellEditingModel(entry.content, row, column);
    readOnly = view.state.readOnly;
    nextProjection.dom.contentEditable =
      readOnly || composition ? "false" : "true";
    nextProjection.dom.tabIndex = 0;
    nextProjection.dom.setAttribute("role", "textbox");
    nextProjection.dom.setAttribute("aria-multiline", "true");
    replacing = true;
    try {
      dom.append(nextProjection.dom);
      if (selection && focused)
        selection.refresh(target, row, column, nextProjection, model);
      else {
        selection?.destroy();
        selection = composition
          ? null
          : createHtmlCellSelectionView(
              view,
              target,
              row,
              column,
              nextProjection,
              model,
            );
      }
      projection = nextProjection;
      old?.destroy();
      old?.dom.remove();
      if (focused) {
        projection.dom.focus();
        selection!.restore();
      }
    } finally {
      replacing = false;
    }
  }
  function refresh(
    next: HtmlTableTarget,
    r: number,
    c: number,
    restoreFocus = true,
  ) {
    if (!restoreFocus) focusSuppressionVersion++;
    invalidate();
    render(next, r, c, false, restoreFocus);
  }
  function locate() {
    const context = htmlTableContext(view.state),
      from = target.context.tables[target.table].table.syntax.from;
    const table =
      context?.tables.findIndex((entry) => entry.table.syntax.from === from) ??
      -1;
    const entry = context?.tables[table];
    if (
      !context ||
      entry?.kind !== "table" ||
      row >= entry.content.grid.rows ||
      column >= entry.content.grid.columns
    )
      return false;
    target = { context, table };
    return true;
  }
  function redraw(restoreFocus = false) {
    job++;
    if (destroyed) return;
    if (retarget) {
      retarget = false;
      if (!locate()) {
        clear();
        return;
      }
    }
    if (!current()) {
      clear();
      return;
    }
    if (composition?.lease) return;
    render(target, row, column, restoreFocus);
  }
  function schedule(replaceProjection = true) {
    // Selection restoration must not cancel a queued projection replacement.
    const pending = replaceProjection ? ++job : job;
    queueMicrotask(() => {
      if (destroyed || pending !== job) return;
      if (replaceProjection) redraw();
      else if (!composition && active()) selection?.restore();
    });
  }
  function command(run: () => void) {
    ownCommand++;
    try {
      run();
    } finally {
      ownCommand--;
      redraw();
    }
  }
  function fail(reason: string) {
    options.onError(Error(`EDITOR_HTML_INPUT_UNSUPPORTED: ${reason}`));
  }
  function beforeinput(raw: Event) {
    const event = raw as InputEvent;
    event.stopPropagation();
    if (composition) {
      if (
        composition.lease &&
        compositionWritable(event, composition) &&
        authority(view.state, composition.lease) &&
        [
          "insertCompositionText",
          "deleteCompositionText",
          "insertFromComposition",
          "insertText",
        ].includes(event.inputType)
      )
        return;
      event.preventDefault();
      if (
        composition.lease &&
        (!compositionWritable(event, composition) ||
          !authority(view.state, composition.lease))
      ) {
        invalidate();
        schedule();
      }
      return;
    }
    event.preventDefault();
    if (!event.cancelable || !writable(event)) return;
    if (
      event.inputType === "insertFromComposition" ||
      event.inputType === "insertFromPaste" ||
      event.inputType === "deleteByCut"
    )
      return;
    if (
      event.inputType === "historyUndo" ||
      event.inputType === "historyRedo"
    ) {
      command(() => {
        runTableHistory(view, event.inputType === "historyRedo");
      });
      return;
    }
    const deletion = /^delete(?:Content|Word)(?:Backward|Forward)$/.test(
      event.inputType,
    );
    let kind: HtmlTableCellInputKind, text: string;
    if (
      event.inputType === "insertText" ||
      event.inputType === "insertReplacementText"
    ) {
      if (typeof event.data !== "string") {
        fail("missing text data");
        return;
      }
      kind = "type";
      text = event.data;
    } else if (event.inputType === "insertLineBreak") {
      kind = "type";
      text = "\n";
    } else if (deletion) {
      kind = event.inputType.endsWith("Backward")
        ? "delete-backward"
        : "delete-forward";
      text = "";
    } else {
      fail(event.inputType);
      return;
    }
    const preparedDeletion = deletion
      ? selection!.prepareDeletion(event.getTargetRanges?.())
      : null;
    const prepared =
      preparedDeletion ?? selection!.prepareRange(event.getTargetRanges?.());
    if (prepared.kind === "stabilized") {
      job++;
      return;
    }
    if (prepared.kind !== "ready") {
      redraw();
      return;
    }
    let range = prepared.range;
    if (
      preparedDeletion?.kind === "ready" &&
      preparedDeletion.selection.collapsed
    ) {
      const entry = target.context.tables[target.table];
      if (entry.kind !== "table") throw Error("EDITOR_HTML_INPUT_OPAQUE");
      const backward = kind === "delete-backward";
      const intent = resolveHtmlCellDeletion(
        entry.content,
        row,
        column,
        preparedDeletion.selection.head,
        backward ? -1 : 1,
        event.inputType.includes("Word") ? "word" : "grapheme",
      );
      if (intent.kind === "none") {
        selection!.sync();
        job++;
        return;
      }
      if (intent.kind === "unsupported") {
        fail(intent.reason);
        redraw();
        return;
      }
      if (intent.kind === "join") {
        command(() => {
          const result = runHtmlTableCellJoin(
            view,
            target,
            row,
            column,
            intent.seamIndex,
            backward ? "backward" : "forward",
          );
          if (result.kind === "rejected") fail(result.reason);
        });
        return;
      }
      range = intent.range;
    }
    command(() => {
      const result = runHtmlTableCellRangeInput(
        view,
        target,
        row,
        column,
        range,
        text,
        kind,
      );
      if (result.kind === "unsupported" || result.kind === "rejected")
        fail(result.reason);
    });
  }
  function input(event: Event) {
    event.stopPropagation();
    if (composition?.lease) {
      if (
        !compositionWritable(event, composition) ||
        !authority(view.state, composition.lease)
      ) {
        invalidate();
        redraw();
      }
      return;
    }
    redraw();
  }
  function compositionstart(event: Event) {
    event.stopPropagation();
    if (
      destroyed ||
      composition ||
      !projection ||
      !projection.dom.contains(event.target as Node)
    )
      return;
    const origin = projection.dom;
    let lease: Lease | null = null;
    try {
      if (writable(event)) {
        const prepared = selection!.prepareRange();
        if (prepared.kind === "ready") {
          const synced = selection!.sync();
          if (
            (synced === "selected" || synced === "unchanged") &&
            writable(event)
          ) {
            const focus = htmlTableFocus(view.state)!;
            lease = {
              target,
              range: prepared.range,
              focus,
              selection: view.state.selection,
            };
          }
        }
      }
    } finally {
      // The browser can mutate even after a rejected or stabilized start.
      job++;
      selection?.destroy();
      selection = null;
      const life: Composition = {
        origin,
        lease,
        end: (end) => compositionend(life, end),
        recover: (event) => recoverComposition(life, event),
        handoff: false,
        data: "",
        preserved: "",
      };
      composition = life;
      origin.addEventListener("compositionend", life.end);
      origin.addEventListener(EDITOR_INPUT_RECOVER_EVENT, life.recover);
      if (!lease) origin.contentEditable = "false";
    }
  }
  function recoverComposition(life: Composition, event: Event) {
    if (composition !== life || !life.handoff || !life.lease ||
        !compositionWritable(event, life) || !authority(view.state, life.lease)) return;
    // Keep the original projection attached while Chromium starts the next
    // composition. Replacing it here would detach that new native input target.
    life.preserved += life.data;
    life.data = "";
    life.handoff = false;
    (event as CustomEvent<{ continued: boolean }>).detail.continued = true;
  }
  function compositionupdate(event: Event) {
    if (composition && event.target === composition.origin)
      composition.data = (event as CompositionEvent).data;
  }
  function compositionend(life: Composition, raw: Event) {
    raw.stopPropagation();
    if (destroyed || composition !== life) return;
    const lease = life.lease;
    const valid =
      !!lease &&
      projection?.dom === life.origin &&
      compositionWritable(raw, life) &&
      authority(view.state, lease);
    const restoreFocus = valid && active();
    const suppressionVersion = focusSuppressionVersion;
    composition = null;
    job++;
    life.origin.removeEventListener("compositionend", life.end);
    life.origin.removeEventListener(EDITOR_INPUT_RECOVER_EVENT, life.recover);
    ownCommand++;
    try {
      const data = life.preserved + ((raw as CompositionEvent).data ?? "");
      if (valid && typeof data === "string" && data.length) {
        const result = runHtmlTableCellRangeInput(
          view,
          lease.target,
          row,
          column,
          lease.range,
          data,
          "composition",
        );
        if (result.kind === "unsupported" || result.kind === "rejected")
          fail(result.reason);
      }
    } finally {
      ownCommand--;
      // Never refresh a controller against a preedit-mutated projection.
      clear();
      // An owner refresh can transfer restoration authority during the commit.
      redraw(restoreFocus && suppressionVersion === focusSuppressionVersion);
    }
  }
  function focusout(raw: Event) {
    const event = raw as FocusEvent;
    if (
      !replacing &&
      composition &&
      !composition.handoff &&
      (!event.relatedTarget || !dom.contains(event.relatedTarget as Node))
    ) {
      invalidate();
      schedule();
    }
  }
  function blur() {
    if (composition && !composition.handoff) {
      invalidate();
      schedule();
    }
  }
  function handoff(event: Event) {
    if (composition && event.target === composition.origin)
      composition.handoff = true;
  }
  function keydown(raw: Event) {
    const event = raw as KeyboardEvent,
      key = event.key.toLowerCase();
    if (composition) {
      event.stopPropagation();
      event.preventDefault();
      return;
    }
    if (
      (key === "home" || key === "end") &&
      !event.altKey &&
      !event.isComposing &&
      !view.composing &&
      !event.defaultPrevented &&
      readable(event)
    ) {
      // Keep line and document boundary commands inside the cell owner.
      event.preventDefault();
      event.stopPropagation();
      if (event.ctrlKey || event.metaKey)
        selection!.moveToCellBoundary(key === "home" ? -1 : 1, event.shiftKey);
      else
        selection!.moveToLineBoundary(key === "home" ? -1 : 1, event.shiftKey);
      return;
    }
    if (
      /^(?:arrowleft|arrowright|arrowup|arrowdown)$/.test(key) &&
      !event.isComposing &&
      !view.composing &&
      !event.defaultPrevented &&
      readable(event)
    ) {
      const mac = /Mac/.test(document.defaultView!.navigator.platform);
      const horizontal = key === "arrowleft" || key === "arrowright";
      if ((!mac && (event.altKey || event.metaKey)) || (mac && event.ctrlKey))
        return;
      if (!horizontal && event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      if (mac && event.metaKey) {
        const direction = key === "arrowleft" || key === "arrowup" ? -1 : 1;
        if (horizontal)
          selection!.moveToLineBoundary(direction, event.shiftKey);
        else selection!.moveToCellBoundary(direction, event.shiftKey);
        return;
      }
      selection!.moveWithinCell(
        horizontal
          ? key === "arrowleft"
            ? "left"
            : "right"
          : key === "arrowup"
            ? "backward"
            : "forward",
        horizontal
          ? (mac ? event.altKey : event.ctrlKey)
            ? "word"
            : "character"
          : event.ctrlKey
            ? "paragraphboundary"
            : "line",
        event.shiftKey,
      );
      return;
    }
    if (
      key === "enter" &&
      event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      event.stopPropagation();
      return;
    }
    if (key === "backspace" || key === "delete") {
      if (
        key === "backspace" &&
        (event.ctrlKey || event.metaKey) &&
        event.shiftKey &&
        !event.altKey
      )
        return;
      event.stopPropagation();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && (key === "z" || key === "y")) {
      event.stopPropagation();
      event.preventDefault();
      if (writable(event))
        command(() => {
          runTableHistory(view, key === "y" || event.shiftKey);
        });
    }
  }
  function clipboard(raw: Event) {
    const event = raw as ClipboardEvent;
    event.stopPropagation();
    event.preventDefault();
    if (!event.cancelable || composition || view.composing || !readable(event))
      return;
    if (event.type === "drop") {
      fail(event.type);
      return;
    }
    const paste = event.type === "paste";
    if (paste && view.state.readOnly) return;
    const prepared = selection!.prepareRange();
    if (prepared.kind === "stabilized") {
      job++;
      return;
    }
    if (prepared.kind !== "ready") {
      redraw();
      return;
    }
    const range = prepared.range;
    if (!paste && range.start === range.end) {
      job++;
      return;
    }
    let text = "";
    if (!paste) {
      const entry = target.context.tables[target.table];
      if (entry.kind !== "table") throw Error("EDITOR_HTML_INPUT_OPAQUE");
      text = buildHtmlCellEditingModel(entry.content, row, column).text.slice(
        range.start,
        range.end,
      );
    }
    try {
      const data = event.clipboardData;
      if (!data) throw Error("EDITOR_HTML_INPUT_CLIPBOARD: missing data");
      if (paste) {
        if (!Array.from(data.types).includes("text/plain"))
          throw Error("EDITOR_HTML_INPUT_CLIPBOARD: missing text/plain");
        text = data.getData("text/plain");
      } else data.setData("text/plain", text);
    } catch (error) {
      options.onError(error);
      job++;
      return;
    }
    if (
      (paste && !text.length) ||
      event.type === "copy" ||
      (!paste && view.state.readOnly)
    ) {
      job++;
      return;
    }
    command(() => {
      const result = runHtmlTableCellRangeInput(
        view,
        target,
        row,
        column,
        range,
        paste ? text : "",
        paste ? "paste" : "cut",
      );
      if (result.kind === "unsupported" || result.kind === "rejected")
        fail(result.reason);
    });
  }
  const hostWindow = document.defaultView!;
  const captureBoundary = (event: KeyboardEvent) => {
    if (
      (event.ctrlKey || event.metaKey) &&
      !event.altKey &&
      !composition &&
      /^Numpad[17]$/.test(event.code) &&
      (event.key === "Home" || event.key === "End") &&
      event.target === projection?.dom
    )
      keydown(event);
  };
  hostWindow.addEventListener("keydown", captureBoundary, true);
  const listeners: [string, (event: Event) => void][] = [
    [EDITOR_INPUT_HANDOFF_EVENT, handoff],
    ["compositionupdate", compositionupdate],
    ["beforeinput", beforeinput],
    ["input", input],
    ["keydown", keydown],
    ["copy", clipboard],
    ["cut", clipboard],
    ["paste", clipboard],
    ["drop", clipboard],
    ["compositionstart", compositionstart],
    ["focusout", focusout],
  ];
  for (const [name, listener] of listeners)
    dom.addEventListener(name, listener);
  document.defaultView!.addEventListener("blur", blur);
  render(target, row, column);
  function positionAtPoint(x: number, y: number) {
    const surface = projection;
    if (
      view.state.readOnly ||
      view.composing ||
      composition ||
      !surface ||
      !current()
    )
      return null;
    const entry = target.context.tables[target.table];
    if (entry.kind !== "table") return null;
    const { from, to } = htmlTableCellAt(entry.content.grid, row, column).cell
      .body;
    return tableCellPointerOffset(
      surface.dom,
      x,
      y,
      to - from,
      (x, y) => {
        const hit = document.caretPositionFromPoint(x, y);
        const position = hit?.offsetNode
          ? surface.sourcePosition(hit.offsetNode, hit.offset, 1)
          : null;
        return position === null ? null : position - from;
      },
    );
  }
  function focus(anchor: number, head: number): boolean {
    if (
      composition ||
      !current() ||
      !dom.isConnected ||
      !projection ||
      !selectHtmlTableCell(view, target, row, column, anchor, head)
    )
      return false;
    job++;
    projection.dom.focus();
    return selection!.restore();
  }
  return {
    dom,
    get composing() {
      return composition !== null;
    },
    focus,
    positionAtPoint,
    focusAtPoint(x, y) {
      const offset = positionAtPoint(x, y);
      return offset !== null && focus(offset, offset);
    },
    update(update) {
      if (destroyed) return;
      if (
        update.docChanged ||
        update.transactions.some((transaction) => transaction.reconfigured)
      )
        linkGesture?.cancel();
      if (composition?.lease)
        for (const tr of update.transactions) {
          if (
            !authority(tr.state, composition.lease) ||
            tr.isUserEvent("undo") ||
            tr.isUserEvent("redo")
          ) {
            invalidate();
            break;
          }
        }
      const history = update.transactions.some(
        (tr) => tr.isUserEvent("undo") || tr.isUserEvent("redo"),
      );
      if (!current()) {
        if (ownCommand || history) retarget = true;
        else clear();
      }
      if (
        !current() ||
        view.state.readOnly !== readOnly ||
        history ||
        (composition && !composition.lease)
      )
        schedule();
      else if (
        !composition &&
        active() &&
        htmlTableFocus(update.startState) !== htmlTableFocus(update.state)
      )
        schedule(false);
    },
    refresh,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      linkGesture?.destroy();
      hostWindow.removeEventListener("keydown", captureBoundary, true);
      job++;
      if (composition)
        composition.origin.removeEventListener(EDITOR_INPUT_RECOVER_EVENT, composition.recover);
      if (composition)
        composition.origin.removeEventListener(
          "compositionend",
          composition.end,
        );
      composition = null;
      document.defaultView!.removeEventListener("blur", blur);
      for (const [name, listener] of listeners)
        dom.removeEventListener(name, listener);
      clear();
      dom.remove();
    },
  };
}
