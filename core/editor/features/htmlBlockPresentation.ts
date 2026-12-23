import { syntaxTree } from "@codemirror/language";
import { Facet, StateEffect, StateField, type EditorState } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
} from "@codemirror/view";
import type { HtmlSourceElement } from "../../markdown/htmlSource";
import { editorBlockDisplay } from "../blockDisplay";
import { htmlSourceModel } from "../htmlSourceContext";
import { inlineRevealPointerHeld } from "../interaction/inlineReveal";

const isSummary = (event: Event) =>
  Boolean((event.target as Element).closest("summary"));
const isInteractive = (event: Event) =>
  Boolean((event.target as Element).closest("video, a, button"));

export const htmlPreviewRenderer = Facet.define<(source: string) => HTMLElement | null>();

const setHtmlEditorFocus = StateEffect.define<boolean>();
const htmlEditorFocused = StateField.define<boolean>({
  create: () => false,
  update(focused, transaction) {
    return (
      transaction.effects.findLast((effect) => effect.is(setHtmlEditorFocus))
        ?.value ?? focused
    );
  },
});

class HtmlBlockWidget extends WidgetType {
  constructor(
    readonly block: HtmlSourceElement,
    readonly source: string,
  ) {
    super();
  }

  eq(other: HtmlBlockWidget): boolean {
    return this.block.from === other.block.from && this.source === other.source;
  }

  toDOM(view: EditorView): HTMLElement {
    const document = view.dom.ownerDocument!;
    const sourcePositions = new WeakMap<Element, number>();
    const create = (node: HtmlSourceElement): HTMLElement => {
      const element = document.createElement(node.tag);
      sourcePositions.set(element, node.opening.to);
      if (node.tag === "details")
        (element as HTMLDetailsElement).open = node.open;
      for (const child of node.children) {
        element.append(
          child.kind === "text"
            ? document.createTextNode(child.value)
            : create(child),
        );
      }
      return element;
    };

    const mixed = this.block.markdownFrom !== undefined || this.block.tag === "video";
    let root = mixed ? view.state.facet(htmlPreviewRenderer)[0]?.(this.source) : create(this.block);
    if (root?.localName !== this.block.tag) {
      root = document.createElement("pre");
      root.textContent = this.source;
    }
    root.classList.add("paraflow-html-block");
    root.tabIndex = 0;
    for (const summary of root.querySelectorAll("summary")) {
      summary.contentEditable = "false";
      summary.setAttribute("aria-keyshortcuts", "F2");
    }
    root.setAttribute("aria-keyshortcuts", "F2");
    const locale = document.documentElement?.getAttribute("lang") ?? "";
    if (root.tagName === "VIDEO") {
      root.title = locale.toLowerCase().startsWith("zh") ? "按 F2 编辑 HTML" : "Press F2 to edit HTML";
    } else if (root.tagName !== "DETAILS")
      root.title = locale.toLowerCase().startsWith("zh")
        ? "单击或按 F2 编辑 HTML"
        : "Click or press F2 to edit HTML";
    const revealSource = (event: Event): void => {
      event.preventDefault();
      view.dispatch({
        selection: {
          anchor:
            sourcePositions.get(event.target as Element) ??
            this.block.opening.to,
        },
        effects: setHtmlEditorFocus.of(true),
        scrollIntoView: true,
        userEvent: "select.pointer",
      });
      view.focus();
    };
    let start: { x: number; y: number } | null = null;
    root.addEventListener("mousedown", (input) => {
      const event = input as MouseEvent;
      start =
        event.button === 0 &&
        !event.shiftKey &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !isSummary(event) && !isInteractive(event)
          ? { x: event.clientX, y: event.clientY }
          : null;
    });
    root.addEventListener("click", (input) => {
      const event = input as MouseEvent;
      const origin = start;
      start = null;
      if (isSummary(event)) {
        if (event.ctrlKey || event.metaKey) revealSource(event);
      } else if (
        origin &&
        Math.hypot(event.clientX - origin.x, event.clientY - origin.y) < 4 &&
        view.state.selection.main.empty
      ) {
        revealSource(event);
      }
    });
    root.addEventListener("keydown", (event) => {
      if ((event as KeyboardEvent).key === "F2") {
        event.stopPropagation();
        revealSource(event);
      }
    });
    root.addEventListener("toggle", () => view.requestMeasure(), true);
    return root;
  }

  ignoreEvent(event: Event): boolean {
    return event.type !== "mousedown" || isSummary(event) || isInteractive(event);
  }
}

function decorations(state: EditorState) {
  if (!state.facet(editorBlockDisplay).htmlBlocks) return Decoration.none;
  const focused = state.field(htmlEditorFocused);
  const blocks = htmlSourceModel(state.doc, syntaxTree(state)).blocks;
  let covered = -1;
  return Decoration.set(
    blocks.flatMap((block) => {
      if (block.from < covered) return [];
      covered = block.to;
      const from = state.doc.lineAt(block.from).from;
      const to = state.doc.lineAt(block.to).to;
      return state.selection.ranges.some((range) =>
        range.empty
          ? focused && from < range.head && range.head < to
          : (from < range.from && range.from < to) ||
            (from < range.to && range.to < to),
      )
        ? []
        : [
            Decoration.replace({
              block: true,
              widget: new HtmlBlockWidget(
                block,
                state.sliceDoc(block.from, block.to),
              ),
            }).range(from, to),
          ];
    }),
  );
}

const htmlBlocks = StateField.define({
  create: decorations,
  update(previous, transaction) {
    const before = transaction.startState;
    const after = transaction.state;
    if (
      transaction.docChanged ||
      before.field(htmlEditorFocused, false) !==
        after.field(htmlEditorFocused) ||
      before.facet(editorBlockDisplay).htmlBlocks !==
        after.facet(editorBlockDisplay).htmlBlocks ||
      syntaxTree(before) !== syntaxTree(after) ||
      (!after.field(inlineRevealPointerHeld) &&
        (transaction.selection || before.field(inlineRevealPointerHeld, false)))
    )
      return decorations(after);
    return previous;
  },
  provide: (field) => EditorView.decorations.from(field),
});

// Only projected ranges are atomic. A block already opened with F2 must
// allow normal source navigation, including the closing tag.
export function adjacentHtmlPosition(state: EditorState, head: number, direction: number) {
  const blocks = state.field(htmlBlocks, false);
  if (!blocks?.size || !direction) return head;
  let target: number | null = head;
  blocks.between(head, head, (from, to) => {
    if (head !== from && head !== to) return;
    const next = direction > 0 ? to + 1 : from - 1;
    target = next >= 0 && next <= state.doc.length ? next : null;
    return false;
  });
  return target;
}

export const htmlBlockPresentation = [
  htmlEditorFocused,
  EditorView.focusChangeEffect.of((_state, focused) =>
    setHtmlEditorFocus.of(focused),
  ),
  ViewPlugin.define((view) => {
    const content = view.contentDOM;
    const clear = () => {
      if (view.state.field(htmlEditorFocused))
        view.dispatch({ effects: setHtmlEditorFocus.of(false) });
    };
    content.addEventListener("blur", clear);
    return {
      destroy() {
        content.removeEventListener("blur", clear);
      },
    };
  }),
  htmlBlocks,
  EditorView.atomicRanges.of((view) => view.state.field(htmlBlocks)),
  EditorView.baseTheme({
    ".paraflow-html-block": {
      boxSizing: "border-box",
      margin: "0.6em 0",
      whiteSpace: "normal",
      cursor: "text",
    },
    ".cm-content .paraflow-html-block, .cm-content .paraflow-html-block *":
      { "&::selection": { backgroundColor: "transparent !important" } },
    "details.paraflow-html-block": {
      borderRadius: "4px",
      transition: "background-color 160ms ease",
      cursor: "default",
    },
    '&:not([data-paraflow-details-hover="false"]) details.paraflow-html-block:hover':
      {
        backgroundColor: "color-mix(in srgb, currentColor 4%, transparent)",
      },
    ":is(.paraflow-structural-gap, .paraflow-paragraph-gap-head, .paraflow-paragraph-editable, .paraflow-paragraph-folded) + .paraflow-html-block":
      {
        marginBlockStart: "0",
      },
    ".paraflow-html-block:has(+ :is(.paraflow-structural-gap, .paraflow-paragraph-gap-head, .paraflow-paragraph-editable, .paraflow-paragraph-folded))":
      {
        marginBlockEnd: "0",
      },
    ".paraflow-html-block summary": {
      cursor: "pointer", lineHeight: "inherit", minHeight: "1.5em",
    },
    ".paraflow-html-block summary:focus-visible": {
      outline: "1px solid var(--paraflow-accent, currentColor)", outlineOffset: "2px",
    },
    ".paraflow-html-block p": { margin: "0.5em 0" },
  }),
];
