import type { EditorState, Extension, Range } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import {
  CODE_TOKEN_COLORS,
  highlightCode,
  type CodeToken,
} from "../../codeHighlight";
import { CODE_PALETTE_CSS_PROPERTIES } from "../../codePalette";
import { codeHighlightContext } from "./context";
import { codeDraftAt } from "./draft";
import { codeBodyText } from "./sourceModel";
import { codeBlockOptions } from "./state";

interface Highlighting {
  readonly decorations: DecorationSet;
  readonly payloads: ReadonlyMap<
    string,
    ReadonlyMap<string, readonly CodeToken[]>
  >;
}

const viewportMargin = 512;

function visibleBlocks(view: EditorView): number[] {
  const model = codeHighlightContext(view.state);
  if (!model) return [];
  const draft = codeDraftAt(view.state);
  const visible: number[] = [];
  let index = 0;
  for (const { from, to } of view.visibleRanges) {
    // Skip distant blocks and visit a block spanning several ranges only once.
    let high = model.blocks.length;
    while (index < high) {
      const mid = (index + high) >>> 1;
      if (model.blocks[mid].syntax.to < from - viewportMargin) index = mid + 1;
      else high = mid;
    }
    for (; index < model.blocks.length; index++) {
      const block = model.blocks[index];
      if (block.syntax.from > to + viewportMargin) break;
      if (draft && block.opening?.mark.from === draft.mark.from) continue;
      if (block.language) visible.push(index);
    }
  }
  return visible;
}

function decorations(
  state: EditorState,
  visible: readonly number[],
  previous?: Highlighting,
): Highlighting {
  const model = codeHighlightContext(state);
  const payloads = new Map<string, Map<string, readonly CodeToken[]>>();
  if (!model) return { decorations: Decoration.none, payloads };
  const ranges: Range<Decoration>[] = [];
  for (const index of visible) {
    const block = model.blocks[index];
    const { from, to } = block.language!;
    const language = model.source.sliceString(from, to);
    const body = codeBodyText(model, index);
    let languagePayloads = payloads.get(language);
    if (!languagePayloads)
      payloads.set(language, (languagePayloads = new Map()));
    const tokens =
      languagePayloads.get(body) ??
      previous?.payloads.get(language)?.get(body) ??
      highlightCode(body, language);
    languagePayloads.set(body, tokens);
    let offset = 0, cursor = 0;
    for (const row of block.rows) {
      if (cursor === tokens.length) break;
      // Residual tab columns exist only in the text passed to the parser.
      const start = offset + (row.partialTab?.residualColumns ?? 0);
      const end = start + row.body.to - row.body.from;
      while (cursor < tokens.length && tokens[cursor].from < end) {
        const token = tokens[cursor];
        const from = Math.max(token.from, start);
        const to = Math.min(token.to, end);
        if (from < to)
          ranges.push(
            Decoration.mark({ class: token.classes }).range(
              row.body.from + from - start,
              row.body.from + to - start,
            ),
          );
        if (token.to > end) break; // Continue a multiline token on the next row.
        cursor++;
      }
      offset = end + 1;
    }
  }
  return { decorations: Decoration.set(ranges), payloads };
}

const highlighting = ViewPlugin.fromClass(
  class {
    visible: number[];
    colors: Highlighting;
    constructor(view: EditorView) {
      this.visible = visibleBlocks(view);
      this.colors = decorations(view.state, this.visible);
    }
    update({ startState, state, view, viewportChanged }: ViewUpdate) {
      const changed =
        codeHighlightContext(startState) !== codeHighlightContext(state) ||
        codeDraftAt(startState) !== codeDraftAt(state);
      if (!changed && !viewportChanged) return;
      const visible = visibleBlocks(view);
      if (
        !changed &&
        visible.length === this.visible.length &&
        visible.every((index, i) => index === this.visible[i])
      )
        return;
      this.visible = visible;
      this.colors = decorations(state, visible, this.colors);
    }
  },
  { decorations: (plugin) => plugin.colors.decorations },
);

const theme = EditorView.baseTheme({
  ...CODE_PALETTE_CSS_PROPERTIES,
  ...Object.fromEntries(
    Object.entries(CODE_TOKEN_COLORS).map(([name, color]) => [
      `.${name}`,
      { color },
    ]),
  ),
  ".cm-line.paraflow-code-row": {
    color: CODE_TOKEN_COLORS["paraflow-code-token-plain"],
  },
});

export function createCodeBlockHighlightExtension(): Extension {
  return [
    highlighting,
    theme,
    EditorView.contentAttributes.compute([codeBlockOptions], (state) => {
      const { syntaxPalette } = state.facet(codeBlockOptions);
      return {
        class:
          syntaxPalette && syntaxPalette !== "theme"
            ? `paraflow-code-palette-${syntaxPalette}`
            : "",
      };
    }),
  ];
}
