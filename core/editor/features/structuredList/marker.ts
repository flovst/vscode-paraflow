import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { WidgetType, type EditorView } from "@codemirror/view";
import {
  containerPresentation,
  listBodySlot,
} from "../../containerPresentation";
import { calloutSourceIndex } from "../callout/sourceModel";
import { listContext } from "./context";
import {
  listFoldAnchors,
  listItemFoldRange,
  runListFoldToggle,
} from "./folding";
export type CheckboxHandler = (view: EditorView, position: number) => boolean;

class ListMarker extends WidgetType {
  constructor(
    readonly label: string,
    readonly checked: boolean | null,
    readonly itemIndex: number,
    readonly slot: string,
    readonly depth: number,
    readonly folded: boolean | null,
    readonly offset: string,
    readonly empty: boolean,
    readonly onCheckbox?: CheckboxHandler,
  ) {
    super();
  }

  eq(other: ListMarker): boolean {
    return (
      this.offset === other.offset &&
      this.label === other.label &&
      this.checked === other.checked &&
      this.itemIndex === other.itemIndex &&
      this.slot === other.slot &&
      this.depth === other.depth &&
      this.folded === other.folded &&
      this.empty === other.empty &&
      this.onCheckbox === other.onCheckbox
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const document = view.dom.ownerDocument!;
    const marker = document.createElement("span");
    // A prose edit above the list moves its offsets without replacing this
    // widget. Resolve actions against the current model, never a stale offset.
    const prefix = () => listContext(view.state)?.model.items[this.itemIndex]?.prefix;
    marker.className = "paraflow-list-marker";
    marker.style.setProperty("--paraflow-list-marker-offset", this.offset);
    marker.style.setProperty("--paraflow-list-body-slot", this.slot);
    marker.style.setProperty("--paraflow-list-depth", String(this.depth));
    if (this.folded !== null) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "paraflow-list-fold";
      button.setAttribute("aria-expanded", String(!this.folded));
      button.setAttribute(
        "aria-label",
        this.folded ? "Expand list item" : "Collapse list item",
      );
      for (const type of ["pointerdown", "mousedown"])
        button.addEventListener(type, (event: Event) => event.preventDefault());
      button.addEventListener("click", (event) => {
        event.preventDefault();
        const owner = prefix();
        if (owner) runListFoldToggle(view, owner.full.from);
      });
      marker.append(button);
    }
    if (this.label) {
      const label = document.createElement("span");
      if (this.label === "•") {
        label.className = "paraflow-list-bullet";
        label.setAttribute("data-list-depth", String(this.depth));
      }
      label.textContent = this.label;
      marker.append(label);
    }
    if (this.checked !== null) {
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = this.checked;
      checkbox.setAttribute("aria-label", "Toggle task");
      for (const type of ["pointerdown", "mousedown"])
        checkbox.addEventListener(type, (event: Event) =>
          event.preventDefault(),
        );
      checkbox.addEventListener("click", (event) => {
        event.preventDefault();
        const token = prefix()?.taskToken;
        if (token) this.onCheckbox?.(view, token.from);
      });
      marker.append(checkbox);
    }
    if (this.empty) {
      const measure = document.createElement("span");
      measure.className = "paraflow-list-caret-metric";
      measure.setAttribute("aria-hidden", "true");
      measure.textContent = "\u200b";
      marker.append(measure);
    }
    return marker;
  }

  coordsAt(dom: HTMLElement, position: number) {
    if (!this.empty) return null;
    // Empty list bodies must use text metrics, not the checkbox or marker box.
    const range = dom.ownerDocument!.createRange();
    range.selectNodeContents(
      dom.querySelector(".paraflow-list-caret-metric")!,
    );
    const text = range.getBoundingClientRect();
    const marker = dom.getBoundingClientRect();
    const left = position === 0 ? marker.left : marker.right;
    return { left, right: left, top: text.top, bottom: text.bottom };
  }

  ignoreEvent(event: Event): boolean {
    const target = (event.target as HTMLElement).tagName;
    return (
      target === "BUTTON" ||
      (["pointerdown", "mousedown", "click"].includes(event.type) &&
        target === "INPUT")
    );
  }
}

export function listMarkerFor(
  state: EditorState,
  itemIndex: number,
  onCheckbox?: CheckboxHandler,
): ListMarker {
  const model = listContext(state)!.model,
    item = model.items[itemIndex],
    { prefix } = item;
  const label =
    item.renderedValue !== null
      ? String(item.renderedValue) + prefix.markerText.slice(-1)
      : prefix.kind === "task"
        ? ""
        : "•";
  const checked = prefix.taskToken
    ? model.source
        .sliceString(prefix.taskToken.from + 1, prefix.taskToken.from + 2)
        .toLowerCase() === "x"
    : null;
  return new ListMarker(
    label,
    checked,
    itemIndex,
    listBodySlot(model, item),
    item.depth,
    model.foldableItems.has(itemIndex) && listItemFoldRange(model, item)
      ? listFoldAnchors(state).includes(prefix.full.from)
      : null,
    containerPresentation(
      model,
      [
        ...model.containerLine(itemIndex, item.lineNumber).ancestors,
        { kind: "list", syntax: item.syntax, prefix: item.prefix.full },
      ],
      calloutSourceIndex(state.doc, syntaxTree(state)),
    ).markerOffsets.get(item.syntax.from)!,
    state.doc.lineAt(prefix.full.to).to === prefix.full.to,
    onCheckbox,
  );
}
