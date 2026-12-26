import {
  StateField,
  type EditorState,
  type Extension,
  type Range,
} from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { editorBlockDisplay } from "../../blockDisplay";
import { EDITOR_TYPOGRAPHY } from "../../themes/appearance";
import {
  createContainerSource,
  type ContainerAncestor,
} from "../../containerSource";
import { calloutLayerSize, containerPresentation } from "../../containerPresentation";
import { codeContext } from "../codeBlock/context";
import { codeDraftAt } from "../codeBlock/draft";
import { codeBlockOptions } from "../codeBlock/state";
import { listContext } from "../structuredList/context";
import { listFoldAnchors, listFoldRange } from "../structuredList/folding";
import {
  CALLOUT_BLOCK_PADDING,
  CALLOUT_TITLE_GAP,
  calloutAppearance,
  calloutFillColor,
} from "./appearance";
import { calloutContext } from "./context";
import { calloutHiddenRanges } from "./folding";
import { calloutForQuote, type CalloutSource } from "./sourceModel";

function surfaceInputs(state: EditorState) {
  const index = calloutContext(state);
  const lists = listContext(state)?.model ?? null;
  const hidden = [
    ...calloutHiddenRanges(state),
    ...(lists
      ? listFoldAnchors(state).flatMap((anchor) => {
          const range = listFoldRange(lists, anchor);
          return range ? [range] : [];
        })
      : []),
  ];
  return {
    index,
    lists,
    hidden,
    code: codeContext(state),
    draft: codeDraftAt(state),
    wordWrap: state.facet(codeBlockOptions).wordWrap,
  };
}

function decorations(
  state: EditorState,
  inputs: ReturnType<typeof surfaceInputs>,
): DecorationSet {
  const { index, lists, hidden, code, draft, wordWrap } = inputs;
  if (!index) return Decoration.none;
  const admitted = index.callouts.filter((callout) => callout.header !== null);
  if (!admitted.length) return Decoration.none;
  const containers = createContainerSource(state.doc, index.tree);
  // Hidden closing lines contribute their padding to the last visible row.
  const rendered = new Map<number, number>();
  const paths = new Map<number, readonly ContainerAncestor[]>();
  index.tree.iterate({
    enter(node) {
      if (node.name === "MathBlock" || node.name.startsWith("SetextHeading")) {
        const last = state.doc.lineAt(node.to);
        rendered.set(last.from, node.name === "MathBlock"
          ? state.doc.lineAt(node.from).from : state.doc.line(last.number - 1).from);
      }
      if (node.name !== "Blockquote" && node.name !== "ListItem") return;
      for (
        let n = state.doc.lineAt(node.from).number;
        n <= state.doc.lineAt(node.to).number;
        n++
      ) {
        const line = state.doc.line(n);
        const path = [
          ...containers.ancestors(node.node, line),
          {
            kind:
              node.name === "Blockquote"
                ? ("quote" as const)
                : ("list" as const),
            syntax: { from: node.from, to: node.to },
            prefix: null,
          },
        ];
        if (path.length > (paths.get(line.from)?.length ?? 0))
          paths.set(line.from, path);
      }
    },
  });
  // Code joins fence source rows onto its first/last rendered body row.
  const scrollRows = new Set<number>();
  for (const block of code?.blocks ?? []) {
    if (draft && draft.mark.from === block.opening?.mark.from) continue;
    const first = block.rows[0];
    const last = block.rows.at(-1);
    if (block.opening && first)
      rendered.set(first.line.from, block.opening.line.from);
    if (block.closing)
      rendered.set(
        block.closing.line.from,
        last && last !== first
          ? last.line.from
          : (block.opening?.line.from ?? last!.line.from),
      );
    if (!wordWrap)
      scrollRows.add(
        last && last !== first
          ? last.line.from
          : (block.opening?.line.from ?? last!.line.from),
      );
  }
  const layers = new Map<number, typeof admitted>();
  const ends = new Map<CalloutSource, number>();
  for (const callout of admitted) {
    for (
      let n = state.doc.lineAt(callout.syntax.from).number;
      n <= state.doc.lineAt(callout.syntax.to).number;
      n++
    ) {
      const line = state.doc.line(n);
      if (hidden.some((range) => range.from < line.to && line.to <= range.to))
        continue;
      const from = rendered.get(line.from) ?? line.from;
      const row = layers.get(from) ?? [];
      if (!row.includes(callout)) row.push(callout);
      layers.set(from, row);
      ends.set(callout, from);
    }
  }
  const filled = state.facet(editorBlockDisplay).calloutStyle === "obsidian";
  const ranges: Range<Decoration>[] = [];
  for (const [from, row] of layers) {
    row.sort((a, b) => a.depth - b.depth);
    const path = paths.get(from)!;
    const geometry = containerPresentation(lists, path, index);
    const closestQuote = path.findLast((part) => part.kind === "quote");
    const inCalloutBody =
      closestQuote && calloutForQuote(index, closestQuote.syntax.from)?.header;
    const images: string[] = [],
      positions: string[] = [],
      sizes: string[] = [];
    const headers: number[] = [],
      last: number[] = [];
    const firstEnd = row.findIndex((callout) => ends.get(callout) === from);
    for (let depth = row.length - 1; depth >= 0; depth--) {
      const callout = row[depth];
      const appearance = calloutAppearance(callout.header!.rawType);
      const offset = geometry.quoteOffsets.get(callout.syntax.from)!;
      const header = from === callout.headerLine.from;
      const end = from === ends.get(callout);
      if (header) headers.unshift(callout.syntax.from);
      if (end) last.unshift(callout.syntax.from);
      const color = filled
        ? calloutFillColor(appearance.color)
        : appearance.color;
      images.push(`linear-gradient(${color},${color})`);
      positions.push(`${offset} 0`);
      sizes.push(calloutLayerSize(offset, depth, end ? depth - firstEnd : 0, filled));
    }
    const rails = [...geometry.quoteOffsets.keys()].map((anchor) =>
      row.some((callout) => callout.syntax.from === anchor)
        ? "none"
        : "linear-gradient(currentColor,currentColor)",
    );
    const nesting = row.length > 1
      ? `;--paraflow-callout-depth:${row.length};--paraflow-callout-ends:${last.length}`
      : "";
    const scrollStyle = scrollRows.has(from)
      ? `;--paraflow-code-scroll-surface-images:${images.join(",")};--paraflow-code-scroll-surface-positions:${positions.join(",")};--paraflow-code-scroll-surface-sizes:${sizes.join(",")}`
      : "";
    const classes = ["paraflow-callout-surface"];
    if (filled && headers.includes(row[0].syntax.from))
      classes.push("paraflow-callout-filled-start");
    if (filled && last.includes(row[0].syntax.from))
      classes.push("paraflow-callout-filled-end");
    if (inCalloutBody) classes.push("paraflow-callout-body-line");
    if (headers.some((anchor) => !last.includes(anchor)))
      classes.push("paraflow-callout-header-with-body");
    ranges.push(
      Decoration.line({
        class: classes.join(" "),
        attributes: {
          "data-callout-anchors": row
            .map((callout) => callout.syntax.from)
            .join(" "),
          "data-callout-kinds": row
            .map((callout) => calloutAppearance(callout.header!.rawType).kind)
            .join(" "),
          "data-callout-headers": headers.join(" "),
          "data-callout-ends": last.join(" "),
          style: `--paraflow-callout-images:${images.join(",")};--paraflow-callout-positions:${positions.join(",")};--paraflow-callout-sizes:${sizes.join(",")};--paraflow-callout-quote-images:${rails.join(",")}${nesting}${scrollStyle}`,
        },
      }).range(from),
    );
  }
  return Decoration.set(ranges, true);
}

export function createCalloutSurfaceExtension(): Extension {
  return [
    StateField.define<{
      inputs: ReturnType<typeof surfaceInputs>;
      decorations: DecorationSet;
    }>({
      create(state) {
        const inputs = surfaceInputs(state);
        return { inputs, decorations: decorations(state, inputs) };
      },
      update(value, transaction) {
        const inputs = surfaceInputs(transaction.state);
        const previous = value.inputs;
        if (
          !transaction.docChanged &&
          !transaction.reconfigured &&
          inputs.index === previous.index &&
          inputs.lists === previous.lists &&
          inputs.code === previous.code &&
          inputs.draft === previous.draft &&
          inputs.wordWrap === previous.wordWrap &&
          inputs.hidden.length === previous.hidden.length &&
          inputs.hidden.every(
            (range, i) =>
              range.from === previous.hidden[i].from &&
              range.to === previous.hidden[i].to,
          )
        )
          return value;
        return { inputs, decorations: decorations(transaction.state, inputs) };
      },
      provide: (field) =>
        EditorView.decorations.from(field, (value) => value.decorations),
    }),
    EditorView.baseTheme({
      ".cm-line.paraflow-callout-surface:not(.paraflow-math-source-row, .paraflow-math-fence-row)":
        {
          backgroundImage: "var(--paraflow-callout-images)",
          backgroundPosition: "var(--paraflow-callout-positions)",
          backgroundSize: "var(--paraflow-callout-sizes)",
          backgroundRepeat: "no-repeat",
        },
      ".cm-line.paraflow-callout-surface.paraflow-quote-rail:not(.paraflow-math-source-row, .paraflow-math-fence-row)::before":
        {
          backgroundImage: "var(--paraflow-callout-quote-images)",
        },
      ".paraflow-callout-filled-start": {
        borderStartStartRadius: "4px",
        borderStartEndRadius: "4px",
      },
      ".paraflow-callout-filled-end": {
        borderEndStartRadius: "4px",
        borderEndEndRadius: "4px",
      },
      '&[data-paraflow-callout-style="obsidian"] :is(.paraflow-table-block, .paraflow-math-companion-shell, .cm-line:is(.paraflow-math-source-row, .paraflow-math-fence-row).paraflow-quote-rail)::before, &[data-paraflow-callout-style="obsidian"] :is(.paraflow-mermaid-live, .paraflow-mermaid-companion)':
        {
          backgroundImage: "var(--paraflow-container-fill-images)",
          backgroundPosition: "var(--paraflow-container-fill-offsets)",
          backgroundSize: "var(--paraflow-container-fill-sizes)",
        },
      ".paraflow-table-block, .paraflow-mermaid-companion, .paraflow-math-companion-shell": {
        paddingInlineEnd: "var(--paraflow-card-right, 0px)",
        paddingBlockEnd: "var(--paraflow-card-bottom, 0px)",
      },
      // The Mermaid preview owns the final inset during editing.
      ".paraflow-mermaid-source:has(+ .paraflow-mermaid-companion)": {
        "--paraflow-callout-block-padding": "0px",
      },
      // Keep the code frame and its internal spacing inside the card.
      ".cm-line.paraflow-callout-surface.paraflow-code-row": {
        borderInlineEnd: `calc(var(--paraflow-callout-depth, 1) * ${EDITOR_TYPOGRAPHY.calloutIndent}) solid transparent`,
        backgroundOrigin: "border-box",
      },
      '.cm-line.paraflow-callout-surface.paraflow-code-row:not([data-callout-ends=""])': {
        borderBlockEnd: `calc(var(--paraflow-callout-ends, 1) * ${CALLOUT_BLOCK_PADDING}) solid transparent`,
      },
      ".cm-line.paraflow-callout-surface:not(.paraflow-code-row, .paraflow-math-fence-row, .paraflow-math-source-row)": {
        paddingInlineEnd: `calc(var(--paraflow-callout-depth, 1) * ${EDITOR_TYPOGRAPHY.calloutIndent})`,
      },
      '.cm-line.paraflow-callout-surface:not([data-callout-headers=""])': {
        paddingBlockStart: CALLOUT_BLOCK_PADDING,
      },
      ".cm-line.paraflow-callout-surface.paraflow-callout-header-with-body": {
        paddingBlockEnd: CALLOUT_TITLE_GAP,
      },
      // The header is also the last visible row of a folded or title-only Callout.
      '.cm-line.paraflow-callout-surface:not(.paraflow-code-row, .paraflow-math-fence-row, [data-callout-ends=""])': {
        paddingBlockEnd: `calc(var(--paraflow-callout-ends, 1) * ${CALLOUT_BLOCK_PADDING})`,
      },
      ".cm-line.paraflow-callout-body-line:is(.paraflow-quote-row, .paraflow-quoted-heading):not(.paraflow-callout-header-projected)":
        {
          color: "var(--paraflow-foreground, CanvasText)",
        },
    }),
  ];
}
