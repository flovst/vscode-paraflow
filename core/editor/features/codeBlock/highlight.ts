import {
  StateField,
  type EditorState,
  type Extension,
  type Range,
} from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import {
  CODE_TOKEN_COLORS,
  highlightCode,
  type CodeToken,
} from "../../codeHighlight";
import { CODE_PALETTE_CSS_PROPERTIES } from "../../codePalette";
import { codeHighlightContext } from "./context";
import { codeDraftAt } from "./draft";
import { codeBodyLineText, codeBodyText } from "./sourceModel";
import { codeBlockOptions } from "./state";

interface Highlighting {
  readonly decorations: DecorationSet;
  readonly payloads: ReadonlyMap<
    string,
    ReadonlyMap<string, readonly CodeToken[]>
  >;
}

function decorations(
  state: EditorState,
  previous?: Highlighting,
): Highlighting {
  const model = codeHighlightContext(state);
  const payloads = new Map<string, Map<string, readonly CodeToken[]>>();
  if (!model) return { decorations: Decoration.none, payloads };
  const draft = codeDraftAt(state);
  const ranges: Range<Decoration>[] = [];
  model.blocks.forEach((block, index) => {
    if (draft && block.opening?.mark.from === draft.mark.from) return;
    const language = block.language
      ? model.source.sliceString(block.language.from, block.language.to)
      : "";
    const body = codeBodyText(model, index);
    let languagePayloads = payloads.get(language);
    if (!languagePayloads)
      payloads.set(language, (languagePayloads = new Map()));
    const tokens =
      languagePayloads.get(body) ??
      previous?.payloads.get(language)?.get(body) ??
      highlightCode(body, language);
    languagePayloads.set(body, tokens);
    let offset = 0;
    block.rows.forEach((row, number) => {
      const length = codeBodyLineText(model, index, number).length;
      const residual = row.partialTab?.residualColumns ?? 0;
      for (const token of tokens) {
        // A residual Tab also owns structure; color only its real body suffix.
        const from = Math.max(token.from, offset + residual);
        const to = Math.min(token.to, offset + length);
        if (from < to)
          ranges.push(
            Decoration.mark({ class: token.classes }).range(
              row.body.from + from - offset - residual,
              row.body.from + to - offset - residual,
            ),
          );
      }
      offset += length + 1;
    });
  });
  return { decorations: Decoration.set(ranges, true), payloads };
}

const highlighting = StateField.define<Highlighting>({
  create: (state) => decorations(state),
  update(value, transaction) {
    return codeHighlightContext(transaction.startState) !==
      codeHighlightContext(transaction.state) ||
      codeDraftAt(transaction.startState) !== codeDraftAt(transaction.state)
      ? decorations(transaction.state, value)
      : value;
  },
  provide: (field) =>
    EditorView.decorations.from(field, (value) => value.decorations),
});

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
