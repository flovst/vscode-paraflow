import type { EditorView, ViewUpdate } from "@codemirror/view";
import type { EditorState, EditorSelection } from "@codemirror/state";
import { tableExit, type TableExit } from "./exitState";
import { resolveTableBlock } from "./blockOwner";
import { insertTableBlockExit } from "./blockExitTransaction";
import { runTableHistory } from "./transaction";

export interface TableBlockExitInput {
  readonly dom: HTMLElement;
  focus(): boolean;
  update(update: ViewUpdate): void;
  destroy(): void;
}
export function createTableBlockExitInput(
  view: EditorView,
  exit: TableExit,
  onError: (error: unknown) => void,
  onReturn: (collapse: boolean) => void,
): TableBlockExitInput {
  const document = view.dom.ownerDocument!,
    dom = document.createElement("div"),
    source = view.state.doc;
  let owner = resolveTableBlock(view.state, exit.tableFrom)!;
  dom.className = "paraflow-table-exit-input";
  dom.setAttribute("contenteditable", String(!view.state.readOnly));
  dom.setAttribute("role", "textbox");
  dom.setAttribute("aria-multiline", "true");
  dom.tabIndex = 0;
  let destroyed = false;
  let composition: { valid: boolean; selection: EditorSelection } | null = null;
  function current(state: EditorState = view.state): boolean {
    const next = resolveTableBlock(state, exit.tableFrom);
    return (
      !destroyed &&
      state.doc === source &&
      tableExit(state) === exit &&
      next?.kind === owner.kind &&
      (next.kind === "markdown" && owner.kind === "markdown"
        ? next.target.model === owner.target.model
        : next.kind === "html" &&
          owner.kind === "html" &&
          next.target.context === owner.target.context)
    );
  }
  function ownsSelection(): boolean {
    const selection = document.getSelection();
    return (
      current() &&
      dom.isConnected &&
      document.activeElement === dom &&
      !!selection?.anchorNode &&
      !!selection.focusNode &&
      dom.contains(selection.anchorNode) &&
      dom.contains(selection.focusNode)
    );
  }
  function owned(event: Event): boolean {
    return (
      !event.defaultPrevented &&
      !!event.target &&
      dom.contains(event.target as Node) &&
      ownsSelection()
    );
  }
  function focus(): boolean {
    if (!current() || !dom.isConnected) return false;
    dom.focus({ preventScroll: true });
    const node = dom.firstChild!;
    document.getSelection()!.setBaseAndExtent(node, 0, node, 0);
    return true;
  }
  function clearTemporaryDOM() {
    dom.replaceChildren(document.createTextNode(""));
  }
  function draw() {
    if (!ownsSelection()) return;
    clearTemporaryDOM();
    focus();
  }
  function invalidate() {
    if (composition) composition.valid = false;
  }
  function guard(run: () => void) {
    try {
      run();
    } catch (error) {
      onError(error);
      draw();
    }
  }
  function apply(
    text: string,
    userEvent: "input.type" | "input.paste" | "input.compose",
  ) {
    if (insertTableBlockExit(view, exit, text, userEvent)) view.focus();
    else draw();
  }
  function consume(event: Event) {
    event.preventDefault();
    event.stopPropagation();
  }
  function beforeinput(raw: Event) {
    const event = raw as InputEvent;
    if (!owned(event)) return;
    if (composition) {
      if (
        composition.valid &&
        !view.state.readOnly &&
        /^(?:insertText|insertCompositionText|deleteCompositionText|insertFromComposition)$/.test(
          event.inputType,
        )
      )
        return;
      consume(event);
      return;
    }
    consume(event);
    if (
      event.isComposing ||
      view.composing ||
      event.inputType === "insertFromComposition"
    )
      return;
    guard(() => {
      if (
        event.inputType === "historyUndo" ||
        event.inputType === "historyRedo"
      ) {
        if (!view.state.readOnly)
          runTableHistory(view, event.inputType === "historyRedo");
      } else if (
        /^insert(?:Text|ReplacementText|Paragraph|LineBreak)$/.test(
          event.inputType,
        )
      ) {
        apply(
          /^(?:insertParagraph|insertLineBreak)$/.test(event.inputType)
            ? "\n"
            : (event.data ?? ""),
          "input.type",
        );
      } else if (event.inputType.startsWith("delete")) draw();
      else throw Error(`TABLE_EXIT_INPUT_UNSUPPORTED: ${event.inputType}`);
    });
  }
  function compositionstart(event: Event) {
    if (!owned(event) || view.state.readOnly || view.composing) return;
    composition = { valid: true, selection: view.state.selection };
  }
  function compositionend(raw: Event) {
    const lease = composition;
    composition = null;
    if (!lease || !owned(raw)) return;
    guard(() => {
      const data = (raw as CompositionEvent).data;
      if (
        lease.valid &&
        !view.state.readOnly &&
        view.state.selection.eq(lease.selection, true) &&
        data
      )
        apply(data, "input.compose");
      else draw();
    });
  }
  function input(raw: Event) {
    if (!composition && owned(raw)) draw();
  }
  function paste(raw: Event) {
    if (!owned(raw)) return;
    consume(raw);
    if (composition || view.state.readOnly || view.composing) return;
    guard(() => {
      const data = (raw as ClipboardEvent).clipboardData;
      if (!data)
        throw Error("Paste not applied: clipboard data is unavailable.");
      const type = ["text/plain", "text/markdown", "text/html"].find((type) =>
        Array.from(data.types).includes(type),
      );
      if (!type)
        throw Error("Paste not applied: clipboard contains no supported text.");
      apply(data.getData(type), "input.paste");
    });
  }
  function keydown(raw: Event) {
    const event = raw as KeyboardEvent;
    if (!owned(event)) return;
    if (
      composition ||
      event.isComposing ||
      event.keyCode === 229 ||
      view.composing
    ) {
      if (event.key === "Tab") event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (
      !event.altKey &&
      (event.ctrlKey || event.metaKey) &&
      /^(?:z|y)$/i.test(event.key)
    ) {
      consume(event);
      if (!view.state.readOnly)
        guard(() => {
          runTableHistory(
            view,
            event.key.toLowerCase() === "y" || event.shiftKey,
          );
        });
    } else if (
      /^(?:ArrowLeft|ArrowRight|ArrowUp|ArrowDown|Home|End|PageUp|PageDown)$/.test(
        event.key,
      )
    ) {
      consume(event);
      if (
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey &&
        (exit.direction > 0
          ? event.key === "ArrowLeft" || event.key === "ArrowUp"
          : event.key === "ArrowRight" || event.key === "ArrowDown")
      )
        guard(() => onReturn(true));
    } else if (
      event.key === "Tab" &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      event.shiftKey === exit.direction > 0
    ) {
      consume(event);
      guard(() => onReturn(false));
    }
  }
  const listeners: [string, (event: Event) => void][] = [
    ["beforeinput", beforeinput],
    ["compositionstart", compositionstart],
    ["compositionend", compositionend],
    ["input", input],
    ["paste", paste],
    ["keydown", keydown],
    ["focusout", invalidate],
  ];
  for (const [name, listener] of listeners)
    dom.addEventListener(name, listener);
  document.defaultView!.addEventListener("blur", invalidate);
  clearTemporaryDOM();
  return {
    dom,
    focus,
    update(update) {
      if (destroyed) return;
      if (composition?.valid)
        for (const tr of update.transactions) {
          if (
            !current(tr.state) ||
            tr.state.readOnly ||
            !tr.state.selection.eq(composition.selection, true) ||
            tr.isUserEvent("undo") ||
            tr.isUserEvent("redo")
          ) {
            invalidate();
            break;
          }
        }
      if (update.state.doc === source && tableExit(update.state) === exit)
        owner = resolveTableBlock(update.state, exit.tableFrom)!;
      dom.setAttribute("contenteditable", String(!update.state.readOnly));
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      composition = null;
      document.defaultView!.removeEventListener("blur", invalidate);
      for (const [name, listener] of listeners)
        dom.removeEventListener(name, listener);
      dom.remove();
    },
  };
}
