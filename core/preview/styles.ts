import { CODE_BLOCK_DISPLAY_CSS } from "./codeBlockDisplay";
import { MERMAID_PREVIEW_CSS } from "../editor/mermaidPreview";
import { FIXED_TAB_CSS } from "../markdown/fixedTabs";
import { SHORTHAND_CSS } from "../markdown/shorthand";
import {
  CALLOUT_BLOCK_PADDING,
  CALLOUT_ICON_GAP,
  CALLOUT_RAIL_WIDTH,
  CALLOUT_TITLE_GAP,
  CALLOUT_TITLE_LINE_HEIGHT,
  calloutAppearance,
} from "../editor/features/callout/appearance";
import {
  EDITOR_TYPOGRAPHY,
  TASK_MARKER_COLORS,
} from "../editor/themes/appearance";
import { CODE_FONT_FAMILY } from "../editor/themes/documentThemes";
import { MATH_RENDER_STYLE } from "../editor/features/math/styles";
import { FOOTNOTE_RETURN_ARROW_SHAPE } from "../editor/features/footnote/styles";

export const READING_VIEW_KATEX_CSS =
  document.body.dataset.katexCss!;

export interface CssSnippet {
  name: string;
  css: string;
  enabled: boolean;
}

export const CSS_SNIPPETS_MAX_SERIALIZED_BYTES = 256 * 1024;

export function validateCssSnippets(value: unknown): CssSnippet[] {
  if (!Array.isArray(value)) throw new Error("CSS_SNIPPET_INVALID");
  const names = new Set<string>();
  const snippets = value.map((candidate) => {
    if (
      typeof candidate !== "object" ||
      candidate === null ||
      typeof candidate.name !== "string" ||
      typeof candidate.css !== "string" ||
      typeof candidate.enabled !== "boolean"
    ) {
      throw new Error("CSS_SNIPPET_INVALID");
    }
    if (candidate.name.trim().length === 0) {
      throw new Error("CSS_SNIPPET_NAME_EMPTY");
    }
    if (candidate.name.includes("\0") || candidate.css.includes("\0")) {
      throw new Error("CSS_SNIPPET_NUL");
    }
    if (names.has(candidate.name)) {
      throw new Error("CSS_SNIPPET_DUPLICATE_NAME");
    }
    names.add(candidate.name);
    return {
      name: candidate.name,
      css: candidate.css,
      enabled: candidate.enabled,
    };
  });
  if (
    new TextEncoder().encode(JSON.stringify(snippets)).byteLength >
    CSS_SNIPPETS_MAX_SERIALIZED_BYTES
  ) {
    throw new Error("CSS_SNIPPETS_TOO_LARGE");
  }
  return snippets;
}

export function readCssSnippets(value: unknown): CssSnippet[] {
  if (typeof value !== "string") return [];
  try {
    return validateCssSnippets(JSON.parse(value));
  } catch {
    return [];
  }
}

export function enabledSnippetCSS(snippets: readonly CssSnippet[]): string[] {
  return snippets.filter(({ enabled }) => enabled).map(({ css }) => css);
}

export const READING_VIEW_CSS = `${CODE_BLOCK_DISPLAY_CSS}
${MERMAID_PREVIEW_CSS}
${FIXED_TAB_CSS}
${SHORTHAND_CSS}
:root { color-scheme: light dark; --paraflow-body-line-height: var(--paraflow-document-line-height, ${EDITOR_TYPOGRAPHY.bodyLineHeight}); --paraflow-paragraph-gap: var(--paraflow-block-gap, ${EDITOR_TYPOGRAPHY.paragraphGap}); }
*, *::before, *::after { box-sizing: border-box; }
html { width: 100%; max-width: 100%; overflow-x: hidden; }
body {
  margin: 0;
  padding: 12px 16px;
  width: 100%;
  max-width: 100%;
  overflow-x: hidden;
  color: var(--paraflow-foreground, CanvasText);
  background: var(--paraflow-background, Canvas);
  font: menu;
  font-family: var(--paraflow-font-family, system-ui);
  font-size: var(--paraflow-font-size, 13px);
}
article { width: 100%; min-width: 0; max-width: var(--paraflow-document-width, 80ch); margin: 0 auto; overflow-wrap: anywhere; line-height: var(--paraflow-body-line-height); }
${EDITOR_TYPOGRAPHY.headingSizes.map((size, index) => `article h${index + 1} { font-size: ${size}; line-height: 1.3; font-weight: 700; }`).join("\n")}
:where(:root[data-paraflow-theme="github"]) article > p { margin-block: var(--paraflow-body-paragraph-gap); }
:where(:root[data-paraflow-theme="github"]) article > :where(ul, ol, blockquote) { margin-block: var(--paraflow-block-gap); }
article > .paraflow-reading-spacing-before { margin-block-start: 0px; }
article > .paraflow-reading-spacing-after { margin-block-end: 0px; }
article > .paraflow-reading-gap { height: var(--paraflow-body-paragraph-gap, var(--paraflow-paragraph-gap)); margin: 0; }
article > .paraflow-reading-empty { height: calc(var(--paraflow-body-line-height) * 1em); margin: 0; }
article > .paraflow-reading-whitespace { height: calc(var(--paraflow-body-line-height) * 1em); margin: 0; white-space: pre; }
:root[data-paraflow-paragraph-indent] article > .paraflow-reading-paragraph { text-indent: 2em; }
:root[data-paraflow-hide-reading-blanks] article > :is(.paraflow-reading-empty, .paraflow-reading-whitespace) { display: none; }
:root[data-paraflow-paragraph-spacing] article > .paraflow-reading-paragraph:not(.paraflow-reading-spacing-before) { margin-block-start: var(--paraflow-paragraph-spacing-override); }
:root[data-paraflow-paragraph-spacing] article > .paraflow-reading-paragraph:not(.paraflow-reading-spacing-after) { margin-block-end: var(--paraflow-paragraph-spacing-override); }
:root[data-paraflow-paragraph-spacing] article > .paraflow-reading-body-gap { height: var(--paraflow-paragraph-spacing-override); }
article hr {
  margin-block: var(--paraflow-block-gap, .8em);
  border: 0;
  border-block-start: 1px solid var(--paraflow-rule, color-mix(in srgb, currentColor 20%, transparent));
}
.paraflow-reading-external-source { white-space: pre-wrap; }
img { max-width: 100%; height: auto; }
article[data-paraflow-image-center="true"] .paraflow-reading-standalone-image { text-align: center; }
pre { max-width: 100%; overflow: auto; }
pre, code, kbd, samp { font-family: var(--paraflow-code-font, ${CODE_FONT_FAMILY}); }
article details {
  box-sizing: border-box;
  margin: 0.6em 0;
  padding: 0.55em 0.8em;
  border: 1px solid var(--paraflow-rule, color-mix(in srgb, currentColor 18%, transparent));
  border-radius: 4px;
}
article details summary { cursor: pointer; }
article:not([data-paraflow-details-hover="false"]) details:hover {
  background-color: color-mix(in srgb, currentColor 4%, transparent);
}
article details p { margin: 0.5em 0; }
.paraflow-reading-table-scroll { max-width: 100%; overflow-x: auto; margin-block: .35em; }
article > .paraflow-reading-table-scroll { margin-block: var(--paraflow-block-gap, .35em) var(--paraflow-table-after-gap, var(--paraflow-block-gap, .35em)); }
.paraflow-reading-table-scroll > table { width: 100%; border-collapse: collapse; }
article :is(th, td) {
  min-width: 1em;
  padding: var(--paraflow-table-cell-padding, .35em .5em);
  vertical-align: var(--paraflow-table-cell-vertical-align, top);
  border: 1px solid var(--paraflow-table-border, ButtonBorder);
  overflow-wrap: anywhere;
}
article th:not([align]) { text-align: start; }
article thead { background-color: var(--paraflow-table-header, color-mix(in srgb, currentColor 6%, transparent)); }
article tbody tr:nth-child(even) { background-color: var(--paraflow-table-alternate, color-mix(in srgb, currentColor 3%, transparent)); }
article :is(ul, ol) { padding-inline-start: ${EDITOR_TYPOGRAPHY.listIndent}; }
article li {
  --paraflow-list-padding-start: var(--paraflow-list-row-padding, 0px);
  position: relative;
  padding-block: var(--paraflow-list-padding-start) var(--paraflow-list-row-padding, 0px);
}
article li > :is(ul, ol), article li > p:first-child { margin-block-start: 0; }
:where(:root[data-paraflow-theme="github"]) article li > p:last-child { margin-block-end: 0; }
/* Loose items and adjacent lists already have a block gap between their rows. */
article li:has(> p:last-child):has(+ li) { padding-block-end: 0; }
article li:has(> p:last-child) + li,
article :is(ul, ol) + :is(ul, ol) > li:first-child { --paraflow-list-padding-start: 0px; }
article li:has(+ li) > p:last-child { margin-block-end: var(--paraflow-paragraph-gap); }
article :is(ul, ol):has(+ :is(ul, ol)),
article :is(ul, ol):has(+ :is(ul, ol)) > li:last-child > p:last-child { margin-block-end: 0; }
article :is(ul, ol):has(+ :is(ul, ol)) > li:last-child { padding-block-end: 0; }
article :is(ul, ol) + :is(ul, ol) { margin-block-start: var(--paraflow-paragraph-gap); }
article ul > li { list-style-type: none; }
article ul > li:not(.task-list-item)::before {
  content: "";
  position: absolute;
  box-sizing: border-box;
  inset-block-start: calc(var(--paraflow-list-padding-start) + (1lh - ${EDITOR_TYPOGRAPHY.bulletSize}) / 2);
  inset-inline-end: calc(100% + .68em);
  inline-size: ${EDITOR_TYPOGRAPHY.bulletSize};
  block-size: ${EDITOR_TYPOGRAPHY.bulletSize};
  aspect-ratio: 1;
  border-radius: var(--paraflow-list-bullet-radius, 50%);
  background: var(--paraflow-list-bullet-fill, currentColor);
  border: var(--paraflow-list-bullet-border, 0);
}
article :is(ul, ol) ul > li:not(.task-list-item)::before {
  border: var(--paraflow-list-bullet-border, 1px solid currentColor);
  background: var(--paraflow-list-bullet-fill, transparent);
}
article :is(ul, ol) :is(ul, ol) ul > li:not(.task-list-item)::before {
  border: var(--paraflow-list-bullet-border, 0);
  border-radius: var(--paraflow-list-bullet-radius, 0);
  background: var(--paraflow-list-bullet-fill, currentColor);
}
article ol { padding-inline-start: max(${EDITOR_TYPOGRAPHY.listIndent}, 3ch); }
article ol > li::marker { font-variant-numeric: tabular-nums; }
article li.task-list-item > input[type="checkbox"],
article li.task-list-item > p > input[type="checkbox"] {
  appearance: none;
  display: inline-grid;
  place-items: center;
  box-sizing: border-box;
  font: inherit;
  width: 1em;
  height: 1em;
  margin: 0 .5em 0 0;
  vertical-align: middle;
  background-color: transparent;
  border: 1px solid ${TASK_MARKER_COLORS.border};
  border-radius: .22em;
  color: inherit;
  opacity: 1;
}
article :is(li.task-list-item, li.task-list-item > p) > input[type="checkbox"]:checked {
  background-color: ${TASK_MARKER_COLORS.accent};
  border-color: ${TASK_MARKER_COLORS.accent};
}
article :is(li.task-list-item, li.task-list-item > p) > input[type="checkbox"]:checked::before {
  content: "";
  box-sizing: border-box;
  width: .55em;
  height: .32em;
  border-inline-start: .12em solid ${TASK_MARKER_COLORS.check};
  border-block-end: .12em solid ${TASK_MARKER_COLORS.check};
  transform: translateY(-.06em) rotate(-45deg);
}
article ul > li.task-list-item > input[type="checkbox"],
article ul > li.task-list-item > p > input[type="checkbox"] {
  position: absolute;
  inset-block-start: calc(var(--paraflow-list-padding-start) + (1lh - 1em) / 2);
  inset-inline-end: calc(100% + .5em);
  margin: 0;
}
blockquote {
  --paraflow-quote-border: 3px;
  margin-inline: 0;
  padding-inline-start: calc(${EDITOR_TYPOGRAPHY.quoteIndent} - var(--paraflow-quote-border));
  border-inline-start: var(--paraflow-quote-border) solid GrayText;
}
.paraflow-math-render { --paraflow-math-error-color: ${MATH_RENDER_STYLE.errorColor}; }
.paraflow-math-render .katex { color: ${MATH_RENDER_STYLE.color}; }
.paraflow-math-render > .katex, .paraflow-math-error:not(.katex-display) > .katex { font-size: ${MATH_RENDER_STYLE.inlineSize}; }
.paraflow-math-render > .katex-display > .katex { font-size: ${MATH_RENDER_STYLE.displaySize}; }
.paraflow-math-error-source { white-space: pre-wrap; }
.paraflow-math-error-token { color: ${MATH_RENDER_STYLE.errorColor}; }
/* As in Live Preview, scroll the padded block so KaTeX's tag spacer fits. */
div.paraflow-math-render {
  padding-inline: ${MATH_RENDER_STYLE.displayInlinePadding};
  overflow-x: auto;
  overflow-y: hidden;
}
:is(div.paraflow-math-render, .paraflow-mermaid-preview) + :is(div.paraflow-math-render, .paraflow-mermaid-preview) {
  margin-block-start: var(--paraflow-paragraph-gap);
}
div.paraflow-math-render + div.paraflow-math-render {
  margin-block-start: ${MATH_RENDER_STYLE.consecutiveGap};
}
article > .paraflow-mermaid-preview + div.paraflow-math-render {
  margin-block-start: ${MATH_RENDER_STYLE.afterMermaidGap};
}
.paraflow-math-render > .katex-display { max-width: 100%; margin: 0; }
[data-md-disabled="true"] { color: GrayText; text-decoration: line-through; }
a[data-md-target] { color: var(--paraflow-source-link, LinkText); text-decoration: underline; text-underline-offset: 2px; }
a[data-md-target]:hover { cursor: pointer; text-decoration-thickness: 2px; }
article sup:has(> a[data-footnote-ref]) { font-size: .75em; line-height: 0; vertical-align: super; }
article a[data-footnote-ref] {
  margin-inline-start: .3em;
  text-decoration: none;
}
article [data-footnotes] { font-size: .875em; color: var(--paraflow-secondary, GrayText); }
article [data-footnotes] > ol > li::marker { color: var(--paraflow-secondary, GrayText); }
article a[data-footnote-backref] {
  display: inline-grid;
  place-items: center;
  inline-size: 1.1em;
  block-size: 1em;
  vertical-align: -.12em;
  user-select: none;
}
article a[data-footnote-backref]::before {
  content: "";
  inline-size: .8em;
  block-size: .8em;
  background-color: currentColor;
  clip-path: ${FOOTNOTE_RETURN_ARROW_SHAPE};
  forced-color-adjust: none;
}
${["note", "info", "tip", "warning", "important", "caution", "custom"].map((kind) => `article .paraflow-reading-callout[data-md-callout-kind="${kind}"] { --paraflow-callout-accent: ${calloutAppearance(kind).color}; }`).join("\n")}
article .paraflow-reading-callout {
  --paraflow-callout-inset: calc(${EDITOR_TYPOGRAPHY.calloutIndent} - ${CALLOUT_RAIL_WIDTH});
  min-width: 0;
  max-width: 100%;
  margin-block: .6em;
  border-inline-start: ${CALLOUT_RAIL_WIDTH} solid var(--paraflow-callout-accent);
  padding-block: ${CALLOUT_BLOCK_PADDING};
  padding-inline-start: var(--paraflow-callout-inset);
  color: var(--paraflow-foreground, CanvasText);
}
article[data-paraflow-callout-style="obsidian"] .paraflow-reading-callout {
  background: color-mix(in srgb, var(--paraflow-callout-accent) 10%, transparent);
  border-inline-start-color: transparent;
  border-radius: 4px;
  padding-inline-end: var(--paraflow-callout-inset);
}
article .paraflow-reading-callout-header {
  display: flex;
  align-items: start;
  gap: ${CALLOUT_ICON_GAP};
  min-width: 0;
  color: var(--paraflow-callout-accent);
  line-height: ${CALLOUT_TITLE_LINE_HEIGHT};
}
article .paraflow-reading-callout-icon-slot { flex: none; display: inline-flex; align-items: center; height: 1lh; }
article .paraflow-reading-callout-icon-slot > svg { display: block; width: 1em; height: 1em; }
article .paraflow-reading-callout-title { min-width: 0; font-weight: 600; overflow-wrap: anywhere; }
article .paraflow-reading-callout-body { min-width: 0; max-width: 100%; }
article .paraflow-reading-callout-body:not([hidden]):has(> *) { margin-block-start: ${CALLOUT_TITLE_GAP}; }
article .paraflow-reading-callout-body > :first-child { margin-block-start: 0; }
article .paraflow-reading-callout-body > :last-child { margin-block-end: 0; }
article .paraflow-reading-callout-body[hidden] { display: none; }
article [data-md-callout-fold] {
  flex: none;
  display: flex;
  align-items: center;
  gap: .4em;
  block-size: 1lh;
  margin: 0;
  padding: 0 .25em;
  border: 0;
  border-radius: 3px;
  color: var(--paraflow-callout-accent);
  background: transparent;
  font: inherit;
  cursor: pointer;
}
article [data-md-callout-fold]::before {
  content: "";
  inline-size: .38em;
  block-size: .38em;
  border-inline-end: 1px solid currentColor;
  border-block-end: 1px solid currentColor;
  transform: rotate(-45deg);
}
article [data-md-callout-fold][aria-expanded="true"]::before { transform: rotate(45deg); }
article [data-md-callout-fold][aria-expanded="false"]::after { content: "…"; color: var(--paraflow-secondary, GrayText); font-size: .8em; }
article [data-md-callout-fold]:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
`;
