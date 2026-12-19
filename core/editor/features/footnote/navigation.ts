import {
  Facet,
  Prec,
  StateEffect,
  StateField,
  type Extension,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import {
  footnoteDefinitionTarget,
  footnoteReferenceTarget,
  type FootnoteRange,
  type FootnoteSourceIndex,
} from "../../../markdown/footnoteSource";
import { footnoteContext } from "./context";
import { goToFootnoteDefinition, goToFootnoteReference } from "./commands";

export type FootnoteHit =
  | {
      readonly index: FootnoteSourceIndex;
      readonly kind: "reference";
      readonly reference: number;
    }
  | {
      readonly index: FootnoteSourceIndex;
      readonly kind: "return";
      readonly definition: number;
      readonly occurrence: number;
    }
  | {
      readonly index: FootnoteSourceIndex;
      readonly kind: "definition";
      readonly definition: number;
    };

// An identity token invalidates DOM from a replaced source/tree without storing source facts.
const tokens = new WeakMap<FootnoteSourceIndex, string>();
let nextToken = 0;
function token(index: FootnoteSourceIndex): string {
  let value = tokens.get(index);
  if (!value) tokens.set(index, (value = String(++nextToken)));
  return value;
}
export function footnoteHitAttributes(
  hit: FootnoteHit,
): Record<string, string> {
  return {
    "data-footnote-index": token(hit.index),
    "data-footnote-kind": hit.kind,
    ...(hit.kind === "reference"
      ? { "data-footnote-reference": String(hit.reference) }
      : { "data-footnote-definition": String(hit.definition) }),
    ...(hit.kind === "return"
      ? { "data-footnote-occurrence": String(hit.occurrence) }
      : {}),
  };
}

export function footnoteHitAt(
  view: EditorView,
  target: EventTarget | null,
): FootnoteHit | null {
  const window = view.dom.ownerDocument!.defaultView!;
  const element =
    target instanceof window.Element
      ? (target as Element)
      : target instanceof window.Node
        ? (target as Node).parentElement
        : null;
  const surface = element?.closest("[data-footnote-kind]") as
    | HTMLElement
    | null
    | undefined;
  const index = view.plugin(navigationPlugin)?.index;
  if (
    !surface ||
    !view.contentDOM.contains(surface) ||
    !index ||
    footnoteContext(view.state) !== index ||
    surface.dataset.footnoteIndex !== token(index)
  )
    return null;
  const kind = surface.dataset.footnoteKind;
  if (kind === "reference") {
    const reference = Number(surface.dataset.footnoteReference);
    return index.references[reference] ? { index, kind, reference } : null;
  }
  const definition = Number(surface.dataset.footnoteDefinition);
  if (!index.definitions[definition]) return null;
  if (kind === "definition") return { index, kind, definition };
  if (kind === "return") {
    const occurrence = Number(surface.dataset.footnoteOccurrence);
    return index.definitions[definition].referenceIndices.some(
      (reference) => index.references[reference].occurrence === occurrence,
    )
      ? { index, kind, definition, occurrence }
      : null;
  }
  return null;
}

const onError = Facet.define<
  (error: unknown) => void,
  (error: unknown) => void
>({
  combine: (values) => values[0],
});
export const clearFootnoteInteraction = StateEffect.define<null>();
export const clearFootnoteFeedback = StateEffect.define<null>();
const setFlash = StateEffect.define<{
  index: FootnoteSourceIndex;
  range: FootnoteRange;
} | null>();
const flash = StateField.define<{
  index: FootnoteSourceIndex;
  range: FootnoteRange;
} | null>({
  create: () => null,
  update(value, tr) {
    if (tr.reconfigured || value?.index !== footnoteContext(tr.state))
      value = null;
    for (const effect of tr.effects)
      if (
        effect.is(clearFootnoteInteraction) ||
        effect.is(clearFootnoteFeedback)
      )
        value = null;
      else if (effect.is(setFlash)) value = effect.value;
    return value;
  },
  provide: (field) =>
    EditorView.decorations.from(field, (value) =>
      value && value.range.from < value.range.to
        ? Decoration.set([
            Decoration.mark({ class: "paraflow-footnote-flash" }).range(
              value.range.from,
              value.range.to,
            ),
          ])
        : Decoration.none,
    ),
});

const navigationPlugin = ViewPlugin.fromClass(
  class {
    index: FootnoteSourceIndex | null;
    private down: {
      hit: FootnoteHit;
      x: number;
      y: number;
      dragged: boolean;
    } | null = null;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private alive = true;
    private status: HTMLElement;
    private move: (event: MouseEvent) => void;
    private release: () => void;
    constructor(readonly view: EditorView) {
      this.index = footnoteContext(view.state);
      const document = view.dom.ownerDocument!;
      this.status = document.createElement("span");
      this.status.className = "paraflow-footnote-status";
      this.status.setAttribute("role", "status");
      this.status.setAttribute("aria-live", "polite");
      view.dom.append(this.status);
      this.move = (event) => {
        if (
          this.down &&
          Math.hypot(event.clientX - this.down.x, event.clientY - this.down.y) >
            4
        )
          this.down.dragged = true;
      };
      this.release = () => {
        this.down = null;
      };
      document.addEventListener("mousemove", this.move);
      document.addEventListener("pointercancel", this.release);
      document.defaultView!.addEventListener("blur", this.release);
    }
    update(update: ViewUpdate) {
      const index = footnoteContext(update.state);
      if (
        index !== this.index ||
        update.transactions.some(
          (tr) =>
            tr.reconfigured ||
            tr.effects.some((effect) => effect.is(clearFootnoteInteraction)),
        )
      ) {
        this.index = index;
        this.clear();
        this.down = null;
      } else if (
        update.transactions.some((tr) =>
          tr.effects.some((effect) => effect.is(clearFootnoteFeedback)),
        )
      )
        this.clear();
    }
    private clear() {
      clearTimeout(this.timer);
      this.timer = undefined;
      this.status.textContent = "";
    }
    mousedown(event: MouseEvent): boolean {
      const hit = footnoteHitAt(this.view, event.target);
      this.down =
        event.button === 0 && hit
          ? { hit, x: event.clientX, y: event.clientY, dragged: false }
          : null;
      return false;
    }
    click(event: MouseEvent): boolean {
      const down = this.down;
      this.down = null;
      if (
        event.button !== 0 ||
        event.detail > 1 ||
        !(event.ctrlKey || event.metaKey) ||
        event.shiftKey ||
        event.altKey ||
        !down ||
        down.dragged ||
        Math.hypot(event.clientX - down.x, event.clientY - down.y) > 4
      )
        return false;
      const hit = footnoteHitAt(this.view, event.target);
      if (!hit || hit.index !== down.hit.index || hit.kind !== down.hit.kind)
        return false;
      if (
        hit.kind === "reference" &&
        (down.hit.kind !== "reference" || hit.reference !== down.hit.reference)
      )
        return false;
      if (
        hit.kind === "return" &&
        (down.hit.kind !== "return" ||
          hit.definition !== down.hit.definition ||
          hit.occurrence !== down.hit.occurrence)
      )
        return false;
      return this.activate(hit);
    }
    keydown(event: KeyboardEvent): boolean {
      if (event.key !== "Enter" && event.key !== " ") return false;
      if (
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        event.repeat
      )
        return false;
      const target = this.view.dom.ownerDocument!.activeElement;
      if (target !== event.target || target?.getAttribute("role") !== "link")
        return false;
      const hit = footnoteHitAt(this.view, event.target);
      return !!hit && this.activate(hit);
    }
    private activate(hit: FootnoteHit): boolean {
      if (hit.kind === "definition") return false;
      this.view.dispatch({ effects: clearFootnoteInteraction.of(null) });
      if (
        this.view.composing ||
        this.view.compositionStarted ||
        footnoteContext(this.view.state) !== hit.index
      )
        return false;
      try {
        const success =
          hit.kind === "reference"
            ? goToFootnoteDefinition(this.view, hit.index, hit.reference)
            : goToFootnoteReference(
                this.view,
                hit.index,
                hit.definition,
                hit.occurrence,
              );
        if (!success) {
          if (
            hit.kind === "reference" &&
            footnoteContext(this.view.state) === hit.index
          ) {
            const reference = hit.index.references[hit.reference];
            if (reference.status !== "resolved")
              this.status.textContent =
                reference.status === "missing"
                  ? `No definition for footnote ${reference.rawId}.`
                  : `Multiple definitions for footnote ${reference.rawId}.`;
          }
          return true;
        }
        this.view.focus();
        let range: FootnoteRange;
        if (hit.kind === "reference") {
          const target = footnoteDefinitionTarget(hit.index, hit.reference)!;
          const definition =
            hit.index.definitions[
              hit.index.references[hit.reference].definitionIndices[0]
            ];
          range =
            definition.rows.find(
              (row) =>
                row.body.from >= target.from && row.body.from < row.body.to,
            )?.body ?? definition.marker;
        } else
          range = footnoteReferenceTarget(
            hit.index,
            hit.definition,
            hit.occurrence,
          )!;
        this.view.dispatch({
          effects: setFlash.of({ index: hit.index, range }),
        });
        this.timer = setTimeout(() => {
          this.timer = undefined;
          if (this.alive && footnoteContext(this.view.state) === hit.index)
            this.view.dispatch({ effects: setFlash.of(null) });
        }, 700);
        return true;
      } catch (error) {
        this.view.state.facet(onError)(error);
        return true;
      }
    }
    compositionstart(): boolean {
      this.clear();
      this.down = null;
      if (this.view.state.field(flash))
        this.view.dispatch({ effects: setFlash.of(null) });
      return false;
    }
    destroy() {
      this.alive = false;
      this.clear();
      const document = this.view.dom.ownerDocument!;
      document.removeEventListener("mousemove", this.move);
      document.removeEventListener("pointercancel", this.release);
      document.defaultView!.removeEventListener("blur", this.release);
      this.status.remove();
      this.down = null;
    }
  },
  {
    eventHandlers: {
      mousedown(event) {
        return this.mousedown(event as MouseEvent);
      },
      click(event) {
        return this.click(event as MouseEvent);
      },
      keydown(event) {
        return this.keydown(event as KeyboardEvent);
      },
      compositionstart() {
        return this.compositionstart();
      },
    },
  },
);

export function createFootnoteNavigationExtension(
  reportError: (error: unknown) => void,
): Extension {
  return [onError.of(reportError), flash, Prec.highest(navigationPlugin)];
}
