import { syntaxTree } from "@codemirror/language";
import { documentText } from "../../../markdown/documentText";
import {
  StateField,
  type EditorState,
  type Extension,
  type Range,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";

import { externalSyntaxRanges } from "../../markdownContext";
import { editorContentOptions } from "../../contentOptions";
import {
  inlineHtmlElementRanges,
  livePreviewMathDescriptors,
} from "../../livePreview";

// Adapted from ParaFlow's 0BSD paragraph/line-break-projection.ts hard-break
// hints; ParaFlow uses its own Markdown parser and owns every decoration.
class HardBreakHint extends WidgetType {
  eq(other: WidgetType): boolean {
    return other instanceof HardBreakHint;
  }

  toDOM(view: EditorView): HTMLElement {
    const marker = view.dom.ownerDocument!.createElement("span");
    marker.className = "paraflow-line-break-marker";
    marker.setAttribute("aria-hidden", "true");
    marker.textContent = "↓";
    return marker;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class HtmlLineBreak extends WidgetType {
  constructor(private readonly atDocumentEnd: boolean) {
    super();
  }

  get lineBreaks(): number {
    return 1;
  }

  toDOM(view: EditorView): HTMLElement {
    const span = view.dom.ownerDocument!.createElement("span");
    span.append(view.dom.ownerDocument!.createElement("br"));
    if (this.atDocumentEnd)
      span.append(view.dom.ownerDocument!.createElement("span"));
    return span;
  }
}

const htmlLineBreak = Decoration.widget({
  widget: new HtmlLineBreak(false),
  side: -1,
});
const terminalHtmlLineBreak = Decoration.widget({
  widget: new HtmlLineBreak(true),
  side: -1,
});

function htmlBreakDecorations(state: EditorState): DecorationSet {
  const source = documentText(state.doc);
  if (!/<br/i.test(source)) return Decoration.none;
  const tree = syntaxTree(state);
  const tags: Array<{ from: number; to: number }> = [];
  tree.iterate({
    enter(node) {
      if (
        node.name === "HTMLTag" &&
        /^<br[ \t]*\/?[ \t]*>$/i.test(state.sliceDoc(node.from, node.to))
      )
        tags.push({ from: node.from, to: node.to });
    },
  });
  if (!tags.length) return Decoration.none;
  const external = externalSyntaxRanges(state, tree);
  const html = inlineHtmlElementRanges(tree.topNode, source);
  const math = livePreviewMathDescriptors(tree, source, html);
  return Decoration.set(
    tags.flatMap(({ from, to }) => {
      if (
        (to !== state.doc.length && to === state.doc.lineAt(to).to) ||
        external.some((range) => range.from <= from && to <= range.to) ||
        html.some((range) => range.from <= from && to <= range.to) ||
        math.some((range) => range.from <= from && to <= range.to)
      )
        return [];
      return [
        (to === state.doc.length ? terminalHtmlLineBreak : htmlLineBreak).range(
          to,
        ),
      ];
    }),
    true,
  );
}

const htmlBreaks = StateField.define<DecorationSet>({
  create: htmlBreakDecorations,
  update: (value, tr) =>
    tr.docChanged || syntaxTree(tr.startState) !== syntaxTree(tr.state)
      ? htmlBreakDecorations(tr.state)
      : value,
  provide: (field) => EditorView.decorations.from(field),
});

export function hardBreakDecorations(
  state: EditorState,
  visibleRanges: readonly { from: number; to: number }[],
): DecorationSet {
  if (!state.facet(editorContentOptions).hardBreakMarkersEnabled)
    return Decoration.none;
  const tree = syntaxTree(state);
  const breaks: Array<{ from: number; to: number }> = [];
  for (const visible of visibleRanges) {
    tree.iterate({
      from: visible.from,
      to: visible.to,
      enter(node) {
        if (
          node.name === "HardBreak" &&
          node.to - 1 >= visible.from &&
          node.to - 1 < visible.to
        )
          breaks.push({ from: node.from, to: node.to });
      },
    });
  }
  if (breaks.length === 0) return Decoration.none;
  const externalRanges = externalSyntaxRanges(state, tree, breaks.at(-1)!.from);
  const source = documentText(state.doc);
  const htmlRanges = inlineHtmlElementRanges(tree.topNode, source);
  const mathRanges = livePreviewMathDescriptors(tree, source, htmlRanges);
  const decorations: Range<Decoration>[] = [];
  for (const node of breaks) {
    if (
      externalRanges.some(
        (range) => range.from <= node.from && node.from <= range.to,
      ) ||
      htmlRanges.some(
        (range) => range.from <= node.from && node.to <= range.to,
      ) ||
      mathRanges.some((range) => range.from <= node.from && node.to <= range.to)
    )
      continue;
    decorations.push(
      Decoration.widget({ widget: new HardBreakHint(), side: 1 }).range(
        node.to - 1,
      ),
    );
  }
  return Decoration.set(decorations, true);
}

export function createLineBreakExtension(): Extension {
  return [
    htmlBreaks,
    EditorView.baseTheme({
      ".paraflow-html-break-marker": {
        color: "inherit",
        opacity: "0.35",
      },
      ".paraflow-line-break-marker": {
        color: "inherit",
        opacity: "0.3",
        pointerEvents: "none",
        userSelect: "none",
      },
    }),
    ViewPlugin.fromClass(
      class {
        tree;
        decorations: DecorationSet;

        constructor(view: EditorView) {
          this.tree = syntaxTree(view.state);
          this.decorations = hardBreakDecorations(
            view.state,
            view.visibleRanges,
          );
        }

        update(update: ViewUpdate): void {
          const tree = syntaxTree(update.state);
          if (
            update.docChanged ||
            update.viewportChanged ||
            this.tree !== tree ||
            update.startState.facet(editorContentOptions)
              .hardBreakMarkersEnabled !==
              update.state.facet(editorContentOptions).hardBreakMarkersEnabled
          ) {
            this.tree = tree;
            this.decorations = hardBreakDecorations(
              update.state,
              update.view.visibleRanges,
            );
          }
        }
      },
      { decorations: (value) => value.decorations },
    ),
  ];
}
