import { javascriptLanguage } from "@codemirror/lang-javascript";
import { highlightTree, tagHighlighter, tags } from "@lezer/highlight";
import { codeLanguageParser } from "./codeLanguages";

export interface CodeToken {
  readonly from: number;
  readonly to: number;
  readonly classes: string;
}

const fallbackTokenColors = {
  "paraflow-code-token-keyword":
    "color-mix(in srgb, CanvasText 40%, #9852c0)",
  "paraflow-code-token-comment": "color-mix(in srgb, CanvasText 55%, Canvas)",
  "paraflow-code-token-string": "color-mix(in srgb, CanvasText 40%, #40925c)",
  "paraflow-code-token-constant":
    "color-mix(in srgb, CanvasText 40%, #cf7346)",
  "paraflow-code-token-tag": "color-mix(in srgb, CanvasText 40%, #c65c71)",
  "paraflow-code-token-property":
    "color-mix(in srgb, CanvasText 40%, #518bba)",
  "paraflow-code-token-type": "color-mix(in srgb, CanvasText 40%, #389c9c)",
  "paraflow-code-token-function":
    "color-mix(in srgb, CanvasText 40%, #518bba)",
  "paraflow-code-token-operator":
    "color-mix(in srgb, CanvasText 75%, Canvas)",
  "paraflow-code-token-punctuation":
    "color-mix(in srgb, CanvasText 75%, Canvas)",
  "paraflow-code-token-plain": "inherit",
  "paraflow-code-token-meta": "color-mix(in srgb, CanvasText 40%, #9852c0)",
};

export const CODE_TOKEN_COLORS: Readonly<Record<string, string>> =
  Object.fromEntries(
    Object.entries(fallbackTokenColors).map(([name, fallback]) => [
      name,
      `var(--${name}, ${fallback})`,
    ]),
  );

export const CODE_TOKEN_CSS = Object.entries(CODE_TOKEN_COLORS)
  .map(([name, color]) => `.${name} { color: ${color}; }`)
  .join("\n");

const tokenTags = [
  { tag: tags.keyword, class: "paraflow-code-token-keyword" },
  { tag: tags.comment, class: "paraflow-code-token-comment" },
  { tag: [tags.string, tags.regexp], class: "paraflow-code-token-string" },
  {
    tag: [tags.number, tags.bool, tags.null],
    class: "paraflow-code-token-constant",
  },
  { tag: tags.tagName, class: "paraflow-code-token-tag" },
  {
    tag: [tags.propertyName, tags.attributeName],
    class: "paraflow-code-token-property",
  },
  { tag: tags.typeName, class: "paraflow-code-token-type" },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
    class: "paraflow-code-token-function",
  },
  {
    tag: [tags.punctuation, tags.derefOperator],
    class: "paraflow-code-token-punctuation",
  },
  { tag: tags.operator, class: "paraflow-code-token-operator" },
  { tag: tags.meta, class: "paraflow-code-token-meta" },
];
const highlighter = tagHighlighter(tokenTags);
const jsHighlighter = tagHighlighter([
  ...tokenTags,
  {
    tag: [tags.propertyName, tags.definition(tags.propertyName)],
    class: "paraflow-code-token-plain",
  },
]);

export function highlightCode(
  source: string,
  language: string,
): readonly CodeToken[] {
  const grammar = codeLanguageParser(language);
  if (!grammar) return [];
  const result: CodeToken[] = [];
  highlightTree(
    grammar.parser.parse(source),
    grammar.data === javascriptLanguage.data ? jsHighlighter : highlighter,
    (from, to, classes) => {
      result.push({ from, to, classes });
    },
  );
  return result;
}
