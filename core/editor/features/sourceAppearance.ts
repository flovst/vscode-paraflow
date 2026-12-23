import {
  HighlightStyle,
  syntaxHighlighting,
  syntaxTree,
} from "@codemirror/language";
import { EditorState, Facet, type Range } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  GutterMarker,
  ViewPlugin,
  WidgetType,
  type ViewUpdate,
  gutter,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightWhitespace,
  lineNumbers,
  scrollPastEnd,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import type { EditorDisplaySettings } from "../displayPreference";
import { documentFrontmatter } from "../markdownContext";
import { CODE_FONT_FAMILY } from "../themes/documentThemes";
import { codeHighlightInSource } from "./codeBlock/state";

const sourceCodeFont = `var(--paraflow-code-font, ${CODE_FONT_FAMILY})`;
const sourceAccent =
  "var(--paraflow-source-link, light-dark(#4183c4, #8fc4ff))";
const sourceMuted =
  "var(--paraflow-quote-color, light-dark(#6e7781, #aeb7c1))";
const sourceActiveLine = "color-mix(in srgb, var(--paraflow-foreground, CanvasText) 5%, var(--paraflow-background, Canvas))";
const documentFontSize = "var(--paraflow-font-size, 13px)";
const sourceGutterWidth = "--paraflow-source-gutter-width";
const sourceGutterInset = "--paraflow-source-gutter-inset";

const sourceHighlight = HighlightStyle.define([
  {
    tag: [tags.comment, tags.quote, tags.meta],
    color: sourceMuted,
  },
  { tag: tags.strong, fontWeight: "700" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  {
    tag: [tags.link, tags.url],
    color: sourceAccent,
    textDecoration: "underline",
  },
  { tag: tags.monospace, class: "paraflow-source-monospace" },
  { tag: [tags.processingInstruction, tags.escape], color: sourceAccent },
  { tag: tags.labelName, color: sourceMuted },
  { tag: tags.tagName, color: "light-dark(#d12444, #ff858e)" },
  { tag: tags.angleBracket, color: sourceMuted },
  { tag: tags.attributeName, color: "light-dark(#9a4c00, #ffc493)" },
  { tag: tags.attributeValue, color: "light-dark(#407500, #a2d275)" },
  {
    tag: [tags.string, tags.regexp],
    color: "var(--paraflow-code-token-string, light-dark(#88501f, #efbb86))",
  },
  {
    tag: [tags.keyword, tags.bool, tags.null],
    color: "light-dark(#84478c, #e3b2ed)",
  },
  { tag: [tags.number, tags.atom], color: "light-dark(#32676d, #91d2d8)" },
]);

const metadataRow = Decoration.line({ class: "paraflow-source-metadata" });
const codeRow = Decoration.line({ class: "paraflow-source-code" });
const quoteRow = Decoration.line({ class: "paraflow-source-quote" });
const headingRows = Array.from({ length: 6 }, (_, index) =>
  Decoration.line({ class: `paraflow-source-heading-${index + 1}` }),
);
const highlightedText = Decoration.mark({
  class: "paraflow-source-highlight",
});
const highlightDelimiter = Decoration.mark({
  class: "paraflow-source-marker",
});
const indentGuide = Decoration.mark({
  class: "paraflow-source-indent-guide",
});

class SourceNewline extends WidgetType {
  constructor(readonly symbol: string) {
    super();
  }

  eq(other: SourceNewline): boolean {
    return this.symbol === other.symbol;
  }

  toDOM(view: EditorView): HTMLElement {
    const marker = view.dom.ownerDocument!.createElement("span");
    marker.className = "paraflow-source-newline";
    marker.setAttribute("aria-hidden", "true");
    marker.dataset.symbol = this.symbol;
    return marker;
  }
}

const softNewline = Decoration.widget({
  widget: new SourceNewline("↵"),
  side: 1,
});
const hardNewline = Decoration.widget({
  widget: new SourceNewline("↴"),
  side: 1,
});

type SourceMetadata = ReturnType<typeof documentFrontmatter>;
type SourceMarks = Pick<
  EditorDisplaySettings,
  "sourceIndentGuides" | "sourceNewlineMarkers"
>;
const sourceMarks = Facet.define<SourceMarks, SourceMarks>({
  combine: (values) =>
    values[0] ?? { sourceIndentGuides: false, sourceNewlineMarkers: false },
  compare: (left, right) =>
    left.sourceIndentGuides === right.sourceIndentGuides &&
    left.sourceNewlineMarkers === right.sourceNewlineMarkers,
});

function physicalLineMarks(
  view: EditorView,
  hardBreaks: ReadonlySet<number>,
): Range<Decoration>[] {
  const { doc, tabSize } = view.state;
  const { sourceIndentGuides, sourceNewlineMarkers } =
    view.state.facet(sourceMarks);
  if (!sourceIndentGuides && !sourceNewlineMarkers) return [];
  const rows = new Set<number>();
  const marks: Range<Decoration>[] = [];
  for (const { from, to } of view.visibleRanges) {
    for (
      let number = doc.lineAt(from).number;
      number <= doc.lineAt(to).number;
      number++
    ) {
      if (rows.has(number)) continue;
      rows.add(number);
      const line = doc.line(number);
      if (sourceNewlineMarkers && number < doc.lines)
        marks.push(
          (hardBreaks.has(line.to) ? hardNewline : softNewline).range(line.to),
        );
      if (!sourceIndentGuides) continue;
      const whitespace = /^[ \t]*/.exec(line.text)![0];
      let column = 0;
      let guide = line.from;
      for (let index = 0; index < whitespace.length; index++) {
        column += whitespace[index] === "\t" ? tabSize - (column % tabSize) : 1;
        if (column % tabSize === 0) {
          const end = line.from + index + 1;
          marks.push(indentGuide.range(guide, end));
          guide = end;
        }
      }
    }
  }
  return marks;
}

function sourcePresentation(view: EditorView, metadata: SourceMetadata) {
  const { doc } = view.state;
  const { sourceNewlineMarkers } = view.state.facet(sourceMarks);
  const tree = syntaxTree(view.state);
  const rows = new Map<number, Decoration>();
  const marks: Range<Decoration>[] = [];
  const hardBreaks = new Set<number>();
  const metadataEnd = metadata?.closed ? metadata.to : -1;
  for (const { from, to } of view.visibleRanges) {
    const addRows = (start: number, end: number, decoration: Decoration) => {
      const first = doc.lineAt(Math.max(start, from)).number;
      const last = doc.lineAt(Math.min(end, to)).number;
      for (let number = first; number <= last; number++)
        rows.set(doc.line(number).from, decoration);
    };
    if (from <= metadataEnd) addRows(0, metadataEnd, metadataRow);
    if (to <= metadataEnd) continue;
    tree.iterate({
      from: Math.max(from, metadataEnd + 1),
      to,
      enter(node) {
        if (node.name !== "Document" && node.from <= metadataEnd) return false;
        const heading = /^(ATX|Setext)Heading([1-6])$/.exec(node.name);
        if (heading) {
          const end =
            heading[1] === "Setext"
              ? doc.lineAt(node.node.getChild("HeaderMark")!.from).from - 1
              : node.to;
          if (end >= from)
            addRows(node.from, end, headingRows[Number(heading[2]) - 1]!);
        } else if (node.name === "FencedCode" || node.name === "CodeBlock") {
          addRows(node.from, node.to, codeRow);
          return false;
        } else if (node.name === "Blockquote") {
          addRows(node.from, node.to, quoteRow);
        } else if (node.name === "HardBreak" && sourceNewlineMarkers) {
          const line = doc.lineAt(node.from);
          if (line.text.endsWith("  ")) hardBreaks.add(line.to);
        } else if (node.name === "Highlight" || node.name === "HighlightMark") {
          const start = Math.max(node.from, from);
          const end = Math.min(node.to, to);
          const mark =
            node.name === "Highlight" ? highlightedText : highlightDelimiter;
          if (start < end) marks.push(mark.range(start, end));
        }
      },
    });
  }
  return Decoration.set(
    [
      ...marks,
      ...physicalLineMarks(view, hardBreaks),
      ...Array.from(rows, ([position, decoration]) =>
        decoration.range(position),
      ),
    ],
    true,
  );
}

const sourcePresentationPlugin = ViewPlugin.fromClass(
  class {
    metadata: SourceMetadata;
    decorations;

    constructor(private readonly view: EditorView) {
      this.metadata = documentFrontmatter(view.state.doc);
      this.decorations = sourcePresentation(view, this.metadata);
      this.measureGutter();
    }

    update(update: ViewUpdate) {
      if (update.docChanged)
        this.metadata = documentFrontmatter(update.state.doc);
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.startState.facet(sourceMarks) !==
          update.state.facet(sourceMarks) ||
        update.startState.tabSize !== update.state.tabSize ||
        syntaxTree(update.startState) !== syntaxTree(update.state)
      ) {
        this.decorations = sourcePresentation(update.view, this.metadata);
      }
      if (
        update.geometryChanged ||
        update.selectionSet ||
        update.docChanged ||
        update.transactions.some((transaction) => transaction.reconfigured)
      )
        this.measureGutter();
    }

    private measureGutter() {
      this.view.requestMeasure({
        key: this,
        read: (view) => {
          const gutter = view.dom.querySelector(".cm-gutters-before");
          const line = view.contentDOM.querySelector(".cm-line");
          const previous = Number.parseFloat(view.dom.style.getPropertyValue('--paraflow-source-gutter-shift')) || 0;
          const shift = gutter && line ? Math.max(0, line.getBoundingClientRect().left - gutter.getBoundingClientRect().right + previous - 8) : 0;
          // A wrapped heading can reflow after the gutter has measured the
          // viewport. Align both active markers to the rendered source row.
          const active = view.contentDOM.querySelector(":scope > .cm-activeLine");
          const marker = gutter?.querySelector(".cm-lineNumbers .cm-activeLineGutter");
          const oldY = parseFloat(view.dom.style.getPropertyValue("--paraflow-active-gutter-y")) || 0;
          const y = active && marker && view.state.selection.ranges.length === 1
            ? oldY + (active.getBoundingClientRect().top - marker.getBoundingClientRect().top) / view.scaleY : 0;
          return {
          shift, y,
          width:
            view.dom
              .querySelector(".cm-gutters-before")
              ?.getBoundingClientRect().width ?? 0,
          inset:
            Number.parseFloat(
              view.dom.ownerDocument!.defaultView!.getComputedStyle(
                view.scrollDOM,
              )!.paddingInlineStart,
            ) || 0,
        }; },
        write: ({ width, inset, shift, y }, view) => {
          view.dom.style.setProperty("--paraflow-active-gutter-y", y + "px");
          view.dom.style.setProperty('--paraflow-source-gutter-shift', `${shift}px`);
          const value = `${width}px`;
          if (view.dom.style.getPropertyValue(sourceGutterWidth) !== value)
            view.dom.style.setProperty(sourceGutterWidth, value);
          const offset = `${inset}px`;
          if (view.dom.style.getPropertyValue(sourceGutterInset) !== offset)
            view.dom.style.setProperty(sourceGutterInset, offset);
        },
      });
    }

    destroy() {
      this.view.dom.style.removeProperty(sourceGutterWidth);
      this.view.dom.style.removeProperty(sourceGutterInset);
      this.view.dom.style.removeProperty('--paraflow-source-gutter-shift');
      this.view.dom.style.removeProperty("--paraflow-active-gutter-y");
    }
  },
  { decorations: (value) => value.decorations },
);

class SourceLineNumber extends GutterMarker {
  constructor(readonly label: string) {
    super();
  }

  eq(other: SourceLineNumber): boolean {
    return this.label === other.label;
  }

  toDOM(view: EditorView): Node {
    return view.dom.ownerDocument!.createTextNode(this.label);
  }
}

function sourceLineNumberSpacer(state: EditorState): SourceLineNumber {
  return new SourceLineNumber("9".repeat(String(state.doc.lines).length));
}

const compactLineNumbers = gutter({
  class: "cm-lineNumbers",
  lineMarker(view, block) {
    const line = view.state.doc.lineAt(block.from);
    const active = view.state.selection.ranges.some(
      ({ head }) => line.from <= head && head <= line.to,
    );
    return active || line.number % 10 === 0
      ? new SourceLineNumber(String(line.number))
      : null;
  },
  lineMarkerChange: (update) => update.selectionSet,
  initialSpacer: (view) => sourceLineNumberSpacer(view.state),
  updateSpacer: (_spacer, update) => sourceLineNumberSpacer(update.state),
});

const lineNumberOptions = {
  compact: compactLineNumbers,
  all: lineNumbers(),
  off: [],
};

export function sourceAppearance(settings: EditorDisplaySettings) {
  return [
    lineNumberOptions[settings.sourceLineNumberStyle],
    settings.sourceActiveLine
      ? [highlightActiveLine(), highlightActiveLineGutter()]
      : [],
    settings.sourceWhitespace ? highlightWhitespace() : [],
    settings.sourceScrollLimit ? [] : scrollPastEnd(),
    sourceMarks.of({
      sourceIndentGuides: settings.sourceIndentGuides,
      sourceNewlineMarkers: settings.sourceNewlineMarkers,
    }),
    EditorState.tabSize.of(settings.sourceTabSize),
    codeHighlightInSource.of(true),
    syntaxHighlighting(sourceHighlight),
    sourcePresentationPlugin,
    EditorView.theme({
      ".cm-gutters.cm-gutters-before:has(> .cm-lineNumbers)": {
        borderWidth: "0",
        borderInlineEnd: "0",
        // Keep the gutter bridge below CodeMirror's cursor at fractional zoom.
        zIndex: "100",
        backgroundColor: "var(--paraflow-background, Canvas)",
        ...(settings.sourceLineNumberPosition === "editor-left"
          ? {
              transform: `translateX(calc(0px - var(${sourceGutterInset}, 0px)))`,
            }
          : { transform: 'translateX(var(--paraflow-source-gutter-shift, 0px))' }),
      },
      '.cm-gutters .cm-activeLineGutter': { transform: 'translateY(var(--paraflow-active-gutter-y, 0px))' },
      '.cm-gutters .cm-activeLineGutter, .cm-content .cm-activeLine': { backgroundColor: sourceActiveLine },
      // The selection layer is behind the text. Keep the active line clear
      // while selecting, so an opaque highlight never covers the glyphs.
      '&:has(.cm-selectionBackground) .cm-content .cm-activeLine': { backgroundColor: 'transparent' },
      ...(settings.sourceLineNumberPosition === 'body-left' ? {
        '.cm-lineNumbers': { overflow: 'visible', order: '1' },
        '.cm-lineNumbers .cm-activeLineGutter': { position: 'relative', backgroundColor: sourceActiveLine },
        '.cm-lineNumbers .cm-activeLineGutter::after': { content: "''", position: 'absolute', left: '100%', top: '0', bottom: '0', width: '8px', backgroundColor: sourceActiveLine, pointerEvents: 'none' },
      } : {}),
    }),
    EditorView.baseTheme({
      '.cm-content[data-paraflow-editor-mode="source"]': {
        fontFamily: "var(--paraflow-font-family, system-ui, sans-serif)",
        lineHeight: "var(--paraflow-document-line-height, 1.6)",
        "& > .cm-line": { paddingInline: "0" },
      },
      ".cm-line:is(.paraflow-source-heading-1, .paraflow-source-heading-2, .paraflow-source-heading-3, .paraflow-source-heading-4, .paraflow-source-heading-5, .paraflow-source-heading-6)":
        {
          fontWeight: "700",
        },
      ".cm-line.paraflow-source-heading-1": {
        fontSize: `calc(${documentFontSize} * 2)`,
      },
      ".cm-line.paraflow-source-heading-2": {
        fontSize: `calc(${documentFontSize} * 1.5)`,
      },
      ".cm-line.paraflow-source-heading-3": {
        fontSize: `calc(${documentFontSize} * 1.25)`,
      },
      ".cm-line.paraflow-source-heading-4": {
        fontSize: `calc(${documentFontSize} * 1.125)`,
      },
      ".cm-line.paraflow-source-quote": { color: sourceMuted },
      ".cm-line.paraflow-source-code": {
        fontFamily: sourceCodeFont,
        fontSize: "var(--paraflow-code-size, .9em)",
      },
      ".cm-line:not(.paraflow-source-code, .paraflow-source-metadata) .paraflow-source-monospace":
        {
          fontFamily: sourceCodeFont,
          fontSize: "var(--paraflow-code-size, .9em)",
          backgroundColor: "var(--paraflow-code-background, transparent)",
        },
      ".cm-line.paraflow-source-metadata": {
        fontFamily: sourceCodeFont,
        fontSize: ".85em",
        lineHeight: `calc(${documentFontSize} * var(--paraflow-document-line-height, 1.6))`,
        color: sourceMuted,
        "& span": {
          font: "inherit",
          textDecoration: "none",
          backgroundColor: "transparent",
          color: "inherit",
        },
      },
      ".paraflow-source-highlight": {
        backgroundColor:
          "var(--paraflow-inline-highlight, light-dark(#f9e6ad, #5a4820))",
      },
      ".paraflow-source-marker": { color: sourceAccent },
      ".paraflow-source-indent-guide": {
        boxShadow: "inset 1px 0 var(--paraflow-table-border, ButtonBorder)",
      },
      ".paraflow-source-newline": {
        position: "relative",
        color: sourceMuted,
        pointerEvents: "none",
      },
      ".paraflow-source-newline::before": {
        content: "attr(data-symbol)",
        marginInlineStart: ".35em",
        position: "absolute",
        whiteSpace: "nowrap",
      },
      ".cm-lineNumbers": {
        lineHeight: "var(--paraflow-document-line-height, 1.6)",
        fontFamily: sourceCodeFont,
        fontSize: ".85em",
      },
      ".cm-lineNumbers .cm-gutterElement": {
        minWidth: "2.2em",
        paddingInline: ".4em",
        color:
          "color-mix(in srgb, var(--paraflow-foreground, CanvasText) 64%, var(--paraflow-background, Canvas))",
        fontVariantNumeric: "tabular-nums",
      },
      ".cm-lineNumbers .cm-activeLineGutter": {
        backgroundColor: sourceActiveLine,
        color: "var(--paraflow-foreground, CanvasText)",
      },
      ".cm-content .cm-activeLine": {
        backgroundColor: sourceActiveLine,
      },
    }),
  ];
}
