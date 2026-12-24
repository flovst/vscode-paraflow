import { Decoration, EditorView, ViewPlugin, WidgetType, runScopeHandlers } from "@codemirror/view";
import { StateEffect, StateField, type EditorState } from "@codemirror/state";
import { isolateHistory } from "@codemirror/commands";
import { documentText } from "../../../markdown/documentText";
import { documentTail } from "./documentTail";
import { tableExit } from "../table/exitState";

// Virtual end-of-document behavior (PAR-EOF-01).
// The tail is an input owner, like a table cell. Navigation never writes source;
// native composition stays in its DOM until commit, including cancellation.
// With no final LF a real paragraph end and the virtual input share a source
// offset. Remember which one owns a reverse selection until it collapses.
type TailOwner = "caret" | "anchor" | null;
const activate = StateEffect.define<TailOwner>();
const active = StateField.define<TailOwner>({ create: () => null, update(value, tr) {
  const effect = tr.effects.find(effect => effect.is(activate));
  if (effect) return effect.value;
  if (tr.docChanged || tr.state.readOnly) return null;
  if (tr.selection) {
    const range = tr.newSelection.main;
    if (range.anchor !== tr.newDoc.length) return null;
    if (value === "caret" && !range.empty) return tr.isUserEvent("select") ? "anchor" : null;
    if (value === "anchor" && range.empty) return null;
  }
  return value;
}});
const owners = new WeakMap<EditorView, HTMLElement>();

class Tail extends WidgetType {
  constructor(readonly source: string, readonly kind: string) { super(); }
  eq(other: Tail) { return this.source === other.source; }
  toDOM(view: EditorView) {
    const doc = view.dom.ownerDocument!;
    const row = doc.createElement("div"); row.className = "paraflow-document-tail"; row.dataset.after = this.kind;
    const input = doc.createElement("div"); input.className = "paraflow-document-tail-input";
    input.contentEditable = String(!view.state.readOnly); input.setAttribute("role", "textbox");
    input.setAttribute("aria-label", "New paragraph"); input.setAttribute("aria-multiline", "true");
    input.tabIndex = -1; input.append(doc.createTextNode("")); row.append(input); owners.set(view,input);
    let composing = false, alive = true;
    const valid = () => alive && !view.state.readOnly && documentText(view.state.doc) === this.source;
    const consume = (event: Event) => { event.preventDefault(); event.stopPropagation(); };
    const commit = (text: string, userEvent = "input.type", allowEmpty = false) => {
      if (!valid() || (!text && !allowEmpty)) return;
      const tail = documentTail(view.state); if (!tail || tail.count >= 2) return;
      text = text.replace(/\r\n?/g, "\n");
      const insert = "\n\n" + text + "\n\n";
      view.dispatch({ changes: {from: tail.end, to: tail.length, insert},
        selection: {anchor: tail.end + 2 + text.length}, userEvent,
        annotations: isolateHistory.of("full"), scrollIntoView: true });
      view.focus();
    };
    input.addEventListener("beforeinput", raw => {
      const event = raw as InputEvent;
      if (composing || event.isComposing) return;
      consume(event);
      if (event.inputType === "insertFromComposition") return;
      if (/^insert(Text|ReplacementText)$/.test(event.inputType)) commit(event.data ?? "");
      else if (event.inputType === "insertParagraph") commit("", "input.type", true);
      else if (event.inputType === "insertLineBreak") commit("\n");
    });
    input.addEventListener("compositionstart", () => { composing = true; });
    input.addEventListener("compositionend", event => {
      composing = false;
      if ((event as CompositionEvent).data) commit((event as CompositionEvent).data, "input.compose");
      else { input.textContent = ""; }
    });
    input.addEventListener("paste", event => { consume(event); if (!composing) commit(event.clipboardData?.getData("text/plain") ?? "", "input.paste"); });
    input.addEventListener("keydown", event => {
      if (composing || event.isComposing || event.keyCode === 229) return;
      if (event.altKey) return;
      // The virtual input has no text to navigate. Use the same document
      // commands as the main editor without forwarding editing shortcuts.
      const mod = event.ctrlKey || event.metaKey;
      const documentKey = mod
        ? ["Home", "ArrowLeft", "ArrowUp"].includes(event.key) || (!event.shiftKey && event.key.toLowerCase() === "a")
        : event.key === "PageUp";
      if (documentKey && runScopeHandlers(view, event, "editor")) {
        consume(event);
        view.focus();
        return;
      }
      if (mod && event.key !== "ArrowUp") return;
      if (event.shiftKey && !["ArrowUp","ArrowLeft","ArrowDown","ArrowRight","Home","End"].includes(event.key)) return;
      if (["ArrowUp","ArrowLeft","Backspace","Escape","Home"].includes(event.key)) {
        consume(event); const tail = documentTail(view.state); if (!tail) return;
        const head = (mod || event.shiftKey) && event.key === "ArrowUp" ? view.state.doc.lineAt(tail.end).from
          : event.shiftKey && event.key === "ArrowLeft" && !tail.count ? view.moveByChar(view.state.selection.main, false).head : tail.end;
        view.dispatch({selection: {anchor: event.shiftKey ? tail.length : head, head}, effects: activate.of(event.shiftKey && head !== tail.length ? "anchor" : null), userEvent: "select.fromTail", scrollIntoView: true}); view.focus();
      } else if (["ArrowDown","ArrowRight","Delete","End"].includes(event.key)) consume(event);
      else if (event.key === "Enter") { consume(event); commit("", "input.type", true); }
    });
    // A click owns preedit here. Once the pointer leaves, the document
    // owns the range, with its anchor at the exact original EOF offset.
    let drag: {id: number; anchor: number} | undefined;
    const move = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.id || !(event.buttons & 1) || !valid()) return;
      const head = event.clientY >= row.getBoundingClientRect().top ? view.state.doc.length
        : view.posAtCoords({x:event.clientX, y:event.clientY}, false);
      if (head === drag.anchor && view.state.field(active) === "caret") return;
      event.preventDefault();
      view.dispatch({selection: {anchor:drag.anchor, head}, effects:activate.of(drag.anchor === view.state.doc.length && head !== drag.anchor ? "anchor" : null), userEvent:"select.pointer", scrollIntoView:true});
      view.focus();
    };
    const end = () => {
      drag = undefined;
      doc.removeEventListener("pointermove", move, true);
      doc.removeEventListener("pointerup", end, true);
      doc.removeEventListener("pointercancel", end, true);
    };
    row.addEventListener("pointerdown", event => {
      if (!valid() || composing || event.button || event.defaultPrevented) return;
      event.preventDefault();
      const anchor = event.shiftKey ? view.state.selection.main.anchor : view.state.doc.length;
      if (event.shiftKey) {
        view.dispatch({selection:{anchor, head:view.state.doc.length}, effects:activate.of(null), userEvent:"select.pointer"});
        view.focus();
      } else enterDocumentTail(view);
      drag = {id:event.pointerId, anchor};
      doc.addEventListener("pointermove", move, true);
      doc.addEventListener("pointerup", end, true);
      doc.addEventListener("pointercancel", end, true);
    });
    (row as HTMLElement & {release?: () => void}).release = () => { end(); alive = false; if (owners.get(view) === input) owners.delete(view); };
    return row;
  }
  ignoreEvent() { return true; }
  destroy(dom: HTMLElement) { (dom as HTMLElement & {release?: () => void}).release?.(); }
}

export function documentTailSelection(state: EditorState) {
  const tail = documentTail(state);
  if (!tail || tail.count >= 2 || state.field(active,false) === undefined || state.readOnly) return null;
  return { selection: { anchor: tail.length }, effects: activate.of("caret"), userEvent: "select.tail" };
}
export function enterDocumentTail(view: EditorView): boolean {
  const selection = documentTailSelection(view.state);
  if (!selection) return false;
  view.dispatch(selection);
  return restoreDocumentTailFocus(view);
}
export function restoreDocumentTailFocus(view: EditorView): boolean {
  if (view.state.field(active,false) !== "caret") return false;
  const input = owners.get(view); if (!input) return false;
  input.focus({preventScroll:true}); const selection = view.dom.ownerDocument!.getSelection();
  selection?.collapse(input,0); input.scrollIntoView({block:"nearest"}); return true;
}
function draw(state: import("@codemirror/state").EditorState) {
  const tail = documentTail(state);
  if (!tail || tail.count >= 2 || state.readOnly || tableExit(state)?.direction === 1) return Decoration.none;
  // Folding the actual empty source row avoids CM manufacturing a replacement
  // line at the EOF edge. Its offset remains legal for search and SourceMode.
  const ranges = tail.count ? [Decoration.line({class:"paraflow-paragraph-folded paraflow-tail-source-edge"}).range(tail.length)] : [];
  ranges.push(Decoration.widget({widget:new Tail(documentText(state.doc),tail.kind),block:true,side:2}).range(tail.length));
  return Decoration.set(ranges,true);
}
const presentation = StateField.define({create:draw,update(value,tr){return tr.docChanged || tr.selection || tr.reconfigured || tableExit(tr.startState)!==tableExit(tr.state) || tr.effects.some(effect=>effect.is(activate)) ? draw(tr.state) : value;},provide:f=>EditorView.decorations.from(f)});
export function createDocumentTailExtension() {
  return [active, presentation, ViewPlugin.define(view => {
    const { scrollDOM } = view;
    let endScroll: number | undefined;
    const revealEnd = () => {
      scrollDOM.scrollTop = scrollDOM.scrollHeight;
      endScroll = scrollDOM.scrollTop;
    };
    const scrolled = () => {
      if (endScroll === undefined) return;
      const { scrollTop, clientHeight, scrollHeight } = scrollDOM;
      endScroll = scrollTop + clientHeight >= scrollHeight - 1 ? scrollTop : undefined;
    };
    const key = (event: KeyboardEvent) => {
      if (!event.shiftKey && !event.altKey && !event.isComposing && (event.ctrlKey || event.metaKey) && event.key === "End") {
        if (event.target === owners.get(view) || (event.target === view.contentDOM && enterDocumentTail(view))) {
          revealEnd();
          event.preventDefault(); event.stopImmediatePropagation();
        }
        return;
      }
      if (event.target !== view.contentDOM || event.defaultPrevented || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || event.isComposing || view.composing) return;
      const selection = view.state.selection.main;
      if (!selection.empty && !(event.key === "ArrowRight" && view.state.field(active) === "anchor")) return;
      const tail = documentTail(view.state); if (!tail || tail.count >= 2) return;
      const head = selection.head;
      const lastRow = view.state.doc.lineAt(tail.end);
      // A wrapped line may still have a following visual row. Looking at the
      // end of this row also works when moving down would land on a folded LF.
      if ((event.key === "ArrowRight" && (!selection.empty || head >= tail.end)) ||
          (event.key === "ArrowDown" && head >= lastRow.from &&
            (head >= tail.end || view.moveToLineBoundary(selection, true, true).head >= tail.end))) {
        if (enterDocumentTail(view)) { event.preventDefault(); event.stopImmediatePropagation(); }
      }
    };
    const pointer = (event: MouseEvent) => {
      if (event.button || event.shiftKey || event.target !== view.contentDOM || view.state.readOnly) return;
      const tail = documentTail(view.state); if (!tail || tail.count >= 2) return;
      const input = owners.get(view); if (!input) return;
      const rect = input.getBoundingClientRect();
      if (rect.height > 0 && event.clientY >= rect.top) {event.preventDefault(); enterDocumentTail(view);}
    };
    // A DOM replacement across a block widget can introduce a phantom LF.
    // Use the source range for typed replacements, leaving IME to CM.
    const replace = (event: InputEvent) => {
      if (event.target !== view.contentDOM || event.defaultPrevented || !event.cancelable ||
          event.inputType !== "insertText" || !event.data || event.isComposing || view.composing || view.state.readOnly) return;
      const {main, ranges} = view.state.selection;
      if (ranges.length !== 1 || main.empty || main.to !== view.state.doc.length) return;
      event.preventDefault();
      view.dispatch({...view.state.replaceSelection(event.data), userEvent:"input.type", scrollIntoView:true});
    };
    view.contentDOM.addEventListener("beforeinput", replace, true);
    scrollDOM.addEventListener("scroll", scrolled);
    view.dom.addEventListener("keydown",key,true); view.contentDOM.addEventListener("mousedown",pointer);
    return {
      update(update) {
        // A late image or a wrapped table can move the end after the keydown.
        if (update.selectionSet || update.docChanged) endScroll = undefined;
        if (endScroll !== undefined && update.heightChanged) queueMicrotask(() => {
          if (endScroll === undefined || view.dom.ownerDocument.activeElement !== owners.get(view)) return;
          // A user scroll can precede its scroll event. A layout shrink can also clamp scrollTop.
          if (scrollDOM.scrollTop < endScroll) scrolled();
          else revealEnd();
        });
        // A selection filter can route a key past the last preview. Its
        // virtual input becomes focusable only after the DOM update.
        if (update.selectionSet && update.state.field(active) === "caret")
          queueMicrotask(() => {
            if (view.dom.ownerDocument.activeElement === view.contentDOM) restoreDocumentTailFocus(view);
          });
      },
      destroy() {
        view.contentDOM.removeEventListener("beforeinput",replace,true);
        scrollDOM.removeEventListener("scroll", scrolled);
        view.dom.removeEventListener("keydown",key,true);
        view.contentDOM.removeEventListener("mousedown",pointer);
        owners.delete(view);
      },
    };
  }), EditorView.editorAttributes.of(view => {
    const range = view.state.selection.main;
    return {class: !range.empty && range.head === view.state.doc.length && documentTail(view.state)?.count === 1
      ? "paraflow-range-at-tail" : ""};
  }), EditorView.baseTheme({
    "&.paraflow-range-at-tail > .cm-scroller > .cm-cursorLayer": {visibility:"hidden"},
    "&.paraflow-range-at-tail.cm-focused .paraflow-document-tail-input": {boxShadow:"inset 1px 0 currentColor"},
    ".paraflow-document-tail": {paddingTop:"var(--paraflow-body-gap-override, var(--paraflow-paragraph-gap))", paddingInline:"4px"},
    ':root[data-paraflow-theme="github"] & .paraflow-document-tail': {paddingTop:"var(--paraflow-body-gap-override, var(--paraflow-body-paragraph-gap))"},
    ':root[data-paraflow-theme="github"] & .paraflow-document-tail[data-after="heading"]': {paddingTop:"var(--paraflow-heading-gap)"},
    ':root[data-paraflow-theme="github"] & .paraflow-document-tail[data-after="code"]': {paddingTop:"var(--paraflow-code-block-gap)"},
    ':root[data-paraflow-theme="github"] & .paraflow-document-tail[data-after="table"]': {paddingTop:"var(--paraflow-table-after-gap)"},
    ".paraflow-document-tail-input": {minHeight:"1lh",lineHeight:"inherit",outline:"none",whiteSpace:"pre-wrap",caretColor:"var(--paraflow-foreground, CanvasText)"},
  })];
}
