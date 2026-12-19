import { StateEffect, StateField, type Extension } from "@codemirror/state";
import {
  ViewPlugin,
  showTooltip,
  tooltips,
  type EditorView,
  type Rect,
  type Tooltip,
  type ViewUpdate,
} from "@codemirror/view";
import { footnoteDefinitionText } from "../../../markdown/footnoteSource";
import { footnoteContext } from "./context";
import {
  clearFootnoteFeedback,
  clearFootnoteInteraction,
  footnoteHitAt,
  type FootnoteHit,
} from "./navigation";

function tooltipSpace(view: EditorView): Rect {
  const editor = view.dom.getBoundingClientRect(),
    scroll = view.scrollDOM.getBoundingClientRect();
  const window = view.dom.ownerDocument!.defaultView!;
  return {
    left: Math.max(0, editor.left, scroll.left),
    right: Math.min(window.innerWidth, editor.right, scroll.right),
    top: Math.max(0, editor.top, scroll.top),
    bottom: Math.min(window.innerHeight, editor.bottom, scroll.bottom),
  };
}
function text(hit: FootnoteHit): string | null {
  if (hit.kind === "reference") {
    const reference = hit.index.references[hit.reference];
    if (reference.status !== "resolved")
      return reference.status === "missing"
        ? `No definition for footnote ${reference.rawId}.`
        : `Multiple definitions for footnote ${reference.rawId}.`;
    return footnoteDefinitionText(hit.index, reference.definitionIndices[0]);
  }
  const definition = hit.index.definitions[hit.definition];
  if (hit.kind === "return")
    return `Footnote ${definition.rawId}. Return to reference ${hit.occurrence}.`;
  return definition.referenceIndices.length
    ? null
    : `No reference for footnote ${definition.rawId}.`;
}
const setTooltip = StateEffect.define<Tooltip | null>();
const tooltip = StateField.define<Tooltip | null>({
  create: () => null,
  update(value, tr) {
    if (
      tr.docChanged ||
      tr.selection ||
      tr.reconfigured ||
      footnoteContext(tr.startState) !== footnoteContext(tr.state)
    )
      value = null;
    for (const effect of tr.effects) {
      if (
        effect.is(clearFootnoteInteraction) ||
        effect.is(clearFootnoteFeedback)
      )
        value = null;
      else if (effect.is(setTooltip)) value = effect.value;
    }
    return value;
  },
  provide: (field) => showTooltip.from(field),
});
type Trigger = { anchor: HTMLElement; hit: FootnoteHit };
let nextPreview = 0;

const preview = ViewPlugin.fromClass(
  class {
    private alive = true;
    private trigger: Trigger | null = null;
    private timer: number | undefined;
    private popup: HTMLElement | null = null;
    private readonly window: NonNullable<Document["defaultView"]>;
    private readonly host: HTMLElement;
    private readonly observer: MutationObserver;
    private readonly scroll = () => this.measure();
    private readonly blur = () => this.close();
    private readonly drag = (event: MouseEvent) => {
      if (event.buttons) this.close();
    };
    private readonly focusIn = (event: FocusEvent) => {
      const hit = footnoteHitAt(this.view, event.target);
      if (hit) this.start(event.target, hit, false);
    };
    private readonly focusOut = (event: FocusEvent) => {
      if (
        event.relatedTarget instanceof this.window.Node &&
        this.view.dom.contains(event.relatedTarget as Node)
      )
        return;
      // CM can blur a readonly surface during its native mousedown handling.
      // Dismiss feedback without cancelling navigation's current pointer hit.
      this.invalidate();
      // Replacing an editable widget can blur it inside CM's DOM update.
      // Wait for that update and preserve a newly focused footnote preview.
      queueMicrotask(() => {
        if (this.alive && !this.trigger)
          this.view.dispatch({ effects: clearFootnoteFeedback.of(null) });
      });
    };
    private readonly keydown = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        (this.trigger || this.view.state.field(tooltip))
      )
        this.close(false);
    };
    constructor(readonly view: EditorView) {
      this.window = view.dom.ownerDocument!.defaultView!;
      this.host = view.dom.parentElement as HTMLElement;
      this.observer = new this.window.MutationObserver(
        (records: MutationRecord[]) => {
          if (this.visibilityChanged(records)) this.close();
        },
      );
      this.observer.observe(this.host, {
        attributes: true,
        attributeFilter: ["hidden"],
      });
      this.observer.observe(view.contentDOM, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["hidden"],
      });
      view.scrollDOM.addEventListener("scroll", this.scroll);
      this.window.addEventListener("resize", this.scroll);
      this.window.addEventListener("blur", this.blur);
      view.dom.ownerDocument!.addEventListener("mousemove", this.drag);
      view.dom.addEventListener("focusin", this.focusIn);
      view.dom.addEventListener("focusout", this.focusOut);
      view.dom.addEventListener("keydown", this.keydown);
    }
    private invalidate() {
      this.window.clearTimeout(this.timer);
      this.timer = undefined;
      this.trigger = null;
    }
    private close(feedback = true) {
      this.invalidate();
      if (this.alive)
        this.view.dispatch({
          effects: feedback
            ? clearFootnoteInteraction.of(null)
            : setTooltip.of(null),
        });
    }
    private visibilityChanged(records: readonly MutationRecord[]) {
      return (
        records.some((record) => record.target === this.host) ||
        !!(
          this.trigger &&
          (!this.view.contentDOM.contains(this.trigger.anchor) ||
            this.trigger.anchor.closest("[hidden]"))
        )
      );
    }
    private current(trigger: Trigger): boolean {
      if (!this.alive || this.trigger !== trigger) return false;
      // Reading can hide and show the retained host before observer delivery.
      if (
        this.visibilityChanged(this.observer.takeRecords()) ||
        this.host.hidden ||
        this.view.composing ||
        this.view.compositionStarted ||
        footnoteContext(this.view.state) !== trigger.hit.index ||
        !footnoteHitAt(this.view, trigger.anchor) ||
        trigger.anchor.closest("[hidden]")
      ) {
        this.invalidate();
        queueMicrotask(() => {
          if (this.alive && !this.trigger) this.close();
        });
        return false;
      }
      return true;
    }
    private start(
      target: EventTarget | null,
      hit: FootnoteHit,
      delayed: boolean,
    ) {
      if (!(target instanceof this.window.Element)) return;
      const anchor = (target as Element).closest(
        "[data-footnote-kind]",
      ) as HTMLElement;
      if (this.trigger?.anchor === anchor) return;
      this.close(false);
      const trigger = (this.trigger = { anchor, hit });
      if (!this.current(trigger) || text(hit) === null) {
        this.invalidate();
        return;
      }
      if (delayed)
        this.timer = this.window.setTimeout(() => {
          this.timer = undefined;
          if (this.current(trigger)) this.measure();
        }, 300);
      else this.measure();
    }
    private measure() {
      const trigger = this.trigger;
      if (!trigger || this.timer !== undefined) return;
      this.view.requestMeasure({
        key: this,
        read: () => {
          const state = this.view.state;
          if (!this.current(trigger)) return { state, value: null };
          const space = tooltipSpace(this.view),
            rect = trigger.anchor.getBoundingClientRect();
          const visible =
            space.right > space.left &&
            space.bottom > space.top &&
            rect.bottom > space.top &&
            rect.top < space.bottom &&
            rect.right >= space.left &&
            rect.left <= space.right &&
            rect.width !== 0 &&
            rect.height !== 0;
          const value: Tooltip | null = visible
            ? {
                pos: this.view.posAtDOM(trigger.anchor),
                above: false,
                create: () => {
                  const dom = this.view.dom.ownerDocument!.createElement("div");
                  dom.className = "paraflow-footnote-tooltip";
                  dom.id = `paraflow-footnote-preview-${++nextPreview}`;
                  dom.setAttribute("role", "tooltip");
                  dom.textContent = text(trigger.hit);
                  trigger.anchor.setAttribute("aria-describedby", dom.id);
                  const constrain = (available: Rect) => {
                    dom.style.maxWidth = `${Math.max(0, available.right - available.left)}px`;
                    dom.style.maxHeight = `${Math.max(0, available.bottom - available.top)}px`;
                  };
                  constrain(space);
                  this.popup = dom;
                  const leave = (event: MouseEvent) => {
                    if (
                      !(event.relatedTarget instanceof this.window.Node) ||
                      !trigger.anchor.contains(event.relatedTarget as Node)
                    )
                      this.close(false);
                  };
                  const preventFocus = (event: Event) => event.preventDefault();
                  dom.addEventListener("mouseleave", leave);
                  dom.addEventListener("mousedown", preventFocus);
                  return {
                    dom,
                    positioned: constrain,
                    destroy: () => {
                      if (this.popup === dom) this.popup = null;
                      if (
                        trigger.anchor.getAttribute("aria-describedby") ===
                        dom.id
                      )
                        trigger.anchor.removeAttribute("aria-describedby");
                      dom.removeEventListener("mouseleave", leave);
                      dom.removeEventListener("mousedown", preventFocus);
                      dom.replaceChildren();
                    },
                  };
                },
              }
            : null;
          return { state, value };
        },
        write: ({ state, value }) =>
          queueMicrotask(() => {
            if (!this.current(trigger) || this.view.state !== state) return;
            if (value) this.view.dispatch({ effects: setTooltip.of(value) });
            else this.close(false);
          }),
      });
    }
    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.selectionSet ||
        footnoteContext(update.startState) !== footnoteContext(update.state) ||
        update.transactions.some(
          (tr) =>
            tr.reconfigured ||
            tr.effects.some(
              (effect) =>
                effect.is(clearFootnoteInteraction) ||
                effect.is(clearFootnoteFeedback),
            ),
        )
      )
        this.invalidate();
      else if (update.geometryChanged) this.measure();
    }
    over(event: MouseEvent) {
      const hit = footnoteHitAt(this.view, event.target);
      if (hit) this.start(event.target, hit, true);
      return false;
    }
    out(event: MouseEvent) {
      if (!this.trigger) return false;
      if (
        event.relatedTarget instanceof this.window.Node &&
        (this.trigger.anchor.contains(event.relatedTarget as Node) ||
          this.popup?.contains(event.relatedTarget as Node))
      )
        return false;
      this.close(false);
      return false;
    }
    compositionstart() {
      this.close();
      return false;
    }
    destroy() {
      this.alive = false;
      this.invalidate();
      this.observer.disconnect();
      this.view.scrollDOM.removeEventListener("scroll", this.scroll);
      this.window.removeEventListener("resize", this.scroll);
      this.window.removeEventListener("blur", this.blur);
      this.view.dom.ownerDocument!.removeEventListener("mousemove", this.drag);
      this.view.dom.removeEventListener("focusin", this.focusIn);
      this.view.dom.removeEventListener("focusout", this.focusOut);
      this.view.dom.removeEventListener("keydown", this.keydown);
    }
  },
  {
    eventHandlers: {
      mouseover(event) {
        return this.over(event as MouseEvent);
      },
      mouseout(event) {
        return this.out(event as MouseEvent);
      },
      compositionstart() {
        return this.compositionstart();
      },
    },
  },
);

export function createFootnoteTooltipExtension(): Extension {
  return [tooltip, tooltips({ tooltipSpace }), preview];
}
