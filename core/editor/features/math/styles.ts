import { EditorView } from "@codemirror/view";
import { CODE_BLOCK_STYLE } from "../codeBlock/styles";

const sourceBorder = `1px solid ${CODE_BLOCK_STYLE.border}`;
const sourceForeground =
  "var(--paraflow-math-source-foreground, var(--paraflow-foreground, CanvasText))";
const sourceCommand =
  "var(--paraflow-math-source-command, light-dark(#170, #a2ce87))";
const sourcePunctuation =
  "var(--paraflow-math-source-punctuation, light-dark(#999, #aaa))";
const sourceDelimiter =
  "color-mix(in srgb, var(--paraflow-foreground, CanvasText) 55%, var(--paraflow-background, Canvas))";
const tooltipBackground = "light-dark(#202122, #e5e7eb)";
// KaTeX Main's x-height is .431em. Match it to the surrounding text face.
export const MATH_RENDER_STYLE = {
  inlineSize: "calc(.95ex / .431)",
  displaySize: "calc(1ex / .431)",
  displayInlinePadding: ".5em",
  consecutiveGap: "calc(var(--paraflow-paragraph-gap) + .75em)",
  afterMermaidGap: "calc(var(--paraflow-paragraph-gap) + 1.5em)",
  errorColor: "light-dark(#b00020, #ff8496)",
  color:
    "color-mix(in srgb, var(--paraflow-foreground, CanvasText) 90%, var(--paraflow-background, Canvas))",
} as const;

export const mathTheme = EditorView.baseTheme({
  '&[data-paraflow-math-source-palette="theme"]': {
    "--paraflow-math-source-command":
      "var(--paraflow-source-link, LinkText)",
    "--paraflow-math-source-punctuation": sourceDelimiter,
  },
  '&[data-paraflow-math-source-palette="one-light"]': {
    "--paraflow-math-source-foreground": "light-dark(#383a42, #d6d8df)",
    "--paraflow-math-source-command": "light-dark(#4078f2, #8eb1ff)",
    "--paraflow-math-source-punctuation": "light-dark(#777c88, #aeb4c0)",
  },
  '&[data-paraflow-math-source-palette="solarized"]': {
    "--paraflow-math-source-foreground": "light-dark(#657b83, #b1bfc1)",
    "--paraflow-math-source-command": "light-dark(#2aa198, #55cbbf)",
    "--paraflow-math-source-punctuation": "light-dark(#839496, #97a8aa)",
  },
  '&[data-paraflow-math-source-palette="light-plus"]': {
    "--paraflow-math-source-foreground": "light-dark(#000, #eee)",
    "--paraflow-math-source-command": "light-dark(#00f, #83a4ff)",
    "--paraflow-math-source-punctuation": "light-dark(#777, #aaa)",
  },
  ".paraflow-math-source-text": {
    fontFamily: CODE_BLOCK_STYLE.fontFamily,
    fontWeight: "normal",
    fontStyle: "normal",
    color: sourceForeground,
  },
  ".paraflow-math-inline-source": {
    fontFamily: CODE_BLOCK_STYLE.fontFamily,
  },
  ".paraflow-math-inline-source .paraflow-math-source-text": {
    color: `color-mix(in srgb, ${sourceCommand} 60%, ${sourceForeground})`,
  },
  ".paraflow-math-delimiter": {
    color: sourceDelimiter,
  },
  ".paraflow-math-token-command": {
    color: sourceCommand,
  },
  ".paraflow-math-token-number": {
    color: sourceForeground,
  },
  ".paraflow-math-token-comment": {
    color: sourcePunctuation,
  },
  ".paraflow-math-token-punctuation": {
    color: sourcePunctuation,
  },
  ".paraflow-math-render": {
    maxWidth: "100%",
    "--paraflow-math-error-color": MATH_RENDER_STYLE.errorColor,
  },
  ".paraflow-math-render .katex": { color: MATH_RENDER_STYLE.color },
  ".paraflow-math-render > .katex, .paraflow-math-error:not(.katex-display) > .katex":
    {
      fontSize: MATH_RENDER_STYLE.inlineSize,
    },
  ".paraflow-math-render > .katex-display > .katex": {
    fontSize: MATH_RENDER_STYLE.displaySize,
  },
  ".paraflow-math-error-source": { whiteSpace: "pre-wrap" },
  ".paraflow-math-error-token": { color: MATH_RENDER_STYLE.errorColor },
  ".paraflow-math-display, .paraflow-math-companion": {
    display: "block",
    contain: "inline-size",
    overflowX: "auto",
    // Horizontal auto would otherwise turn the default vertical visible into auto.
    overflowY: "hidden",
    paddingInline: MATH_RENDER_STYLE.displayInlinePadding,
    boxSizing: "border-box",
  },
  ".paraflow-math-display > .katex-display, .paraflow-math-companion > .katex-display":
    { margin: "0" },
  ".cm-line:has(> .paraflow-math-display) + :is(.paraflow-paragraph-gap-head, .paraflow-structural-gap):has(+ .cm-line > .paraflow-math-display)":
    { minHeight: MATH_RENDER_STYLE.consecutiveGap },
  ".cm-line:has(> .paraflow-math-display) + .cm-line:has(> .paraflow-math-display)":
    { paddingBlockStart: MATH_RENDER_STYLE.consecutiveGap },
  ".paraflow-mermaid-live:not([data-mermaid-nested]) + :is(.paraflow-paragraph-gap-head, .paraflow-structural-gap):has(+ .cm-line:not(.paraflow-quote-rail) > .paraflow-math-display:not(.paraflow-list-marker ~ *))":
    { minHeight: MATH_RENDER_STYLE.afterMermaidGap },
  ".paraflow-mermaid-live:not([data-mermaid-nested]) + .cm-line:not(.paraflow-quote-rail):has(> .paraflow-math-display:not(.paraflow-list-marker ~ *))":
    { paddingBlockStart: MATH_RENDER_STYLE.afterMermaidGap },
  ".paraflow-math-display[data-math-editable]": {
    borderRadius: CODE_BLOCK_STYLE.radius,
    cursor: "text",
  },
  ".paraflow-math-display[data-math-editable]:hover": {
    backgroundColor: CODE_BLOCK_STYLE.background,
  },
  ".cm-line.paraflow-math-block": {
    position: "relative",
    paddingLeft: "var(--paraflow-container-padding)",
  },
  ".paraflow-math-block:not(.paraflow-math-source-row, .paraflow-math-fence-row) > .cm-widgetBuffer":
    {
      // Block output owns the height. Keep CodeMirror's caret anchors out of flow.
      position: "absolute",
    },
  ".cm-line.paraflow-math-source-row, .cm-line.paraflow-math-fence-row": {
    "--paraflow-math-gutter":
      "max(1.9em, calc(var(--paraflow-math-digits) * .55em + .75em))",
    boxSizing: "border-box",
    marginInlineStart: "var(--paraflow-container-padding)",
    marginInlineEnd: "var(--paraflow-card-right, 0px)",
    paddingInline: "calc(var(--paraflow-math-gutter) + .55em) .5em",
    backgroundColor: CODE_BLOCK_STYLE.background,
    lineHeight: "1.5",
    whiteSpace: "pre-wrap",
    borderInline: sourceBorder,
  },
  ".paraflow-math-source-row .paraflow-math-source-text": {
    fontSize: CODE_BLOCK_STYLE.fontSize,
  },
  ".cm-line.paraflow-math-fence-row": {
    lineHeight: "1",
    minHeight: "1em",
  },
  '.cm-line.paraflow-math-fence-row[data-math-fence="open"]': {
    borderBlockStart: sourceBorder,
    borderStartStartRadius: CODE_BLOCK_STYLE.radius,
    borderStartEndRadius: CODE_BLOCK_STYLE.radius,
    marginBlockStart: ".9em",
    paddingBlockStart: ".4em",
  },
  '.cm-line.paraflow-math-fence-row[data-math-fence="close"]': {
    paddingBlockEnd: ".4em",
  },
  ".cm-line:is(.paraflow-math-source-row, .paraflow-math-fence-row).paraflow-quote-rail::before, .paraflow-math-companion-shell::before":
    {
      content: '""',
      position: "absolute",
      insetBlock: "0",
      left: "calc(-1 * var(--paraflow-container-padding) - var(--paraflow-math-row-border, 0px))",
      right: "calc(-1 * var(--paraflow-math-end-offset, 0px))",
      pointerEvents: "none",
      backgroundImage: "var(--paraflow-container-rail-images)",
      backgroundPosition: "var(--paraflow-container-rail-offsets)",
      backgroundSize: "var(--paraflow-container-rail-sizes)",
      backgroundRepeat: "no-repeat",
      opacity: "1",
    },
  ".cm-line:is(.paraflow-math-source-row, .paraflow-math-fence-row).paraflow-quote-rail":
    {
      "--paraflow-math-row-border": "1px",
      "--paraflow-math-end-offset": "calc(var(--paraflow-card-right, 0px) + 1px)",
    },
  '.cm-line.paraflow-math-fence-row.paraflow-quote-rail[data-math-fence="open"]::before':
    { insetBlockStart: "calc(-.9em - 1px)" },
  ".paraflow-math-fence-row .paraflow-list-marker": {
    position: "absolute",
    left: "calc(var(--paraflow-list-marker-offset) - var(--paraflow-container-padding))",
    marginLeft: "0",
  },
  ".paraflow-math-fence": {
    position: "absolute",
    insetInlineStart: "0",
    width: "var(--paraflow-math-gutter)",
    paddingInlineEnd: ".7ch",
    boxSizing: "border-box",
    fontFamily: CODE_BLOCK_STYLE.fontFamily,
    color: sourceDelimiter,
    textAlign: "end",
    pointerEvents: "none",
    userSelect: "none",
  },
  ".paraflow-math-source-row[data-math-line]::after": {
    content: "attr(data-math-line)",
    position: "absolute",
    insetBlock: "0",
    insetInlineStart: "0",
    boxSizing: "border-box",
    width: "var(--paraflow-math-gutter)",
    paddingInlineEnd: ".7ch",
    borderInlineEnd: sourceBorder,
    color: CODE_BLOCK_STYLE.muted,
    fontFamily: CODE_BLOCK_STYLE.fontFamily,
    textAlign: "end",
    pointerEvents: "none",
    userSelect: "none",
  },
  ".paraflow-math-source-caption": {
    position: "absolute",
    insetInlineEnd: ".55em",
    insetBlockEnd: "calc(100% + 2px)",
    color: CODE_BLOCK_STYLE.muted,
    font: ".75em/1.2 system-ui, sans-serif",
    pointerEvents: "none",
    userSelect: "none",
  },
  ".paraflow-math-source-caption::before": { content: '"LaTeX"' },
  ".paraflow-math-companion": {
    paddingBlock: ".4em",
    border: sourceBorder,
    borderBlockEndColor: sourceDelimiter,
    borderEndStartRadius: CODE_BLOCK_STYLE.radius,
    borderEndEndRadius: CODE_BLOCK_STYLE.radius,
    backgroundColor: "var(--paraflow-background, Canvas)",
  },
  ".paraflow-math-companion-shell": {
    position: "relative",
    marginInlineStart: "var(--paraflow-container-padding)",
  },
  ".cm-content .paraflow-math-companion-shell, .cm-content .paraflow-math-companion-shell *":
    {
      userSelect: "none",
      // Gecko can paint a native range that began in a neighboring source row.
      "&::selection": { backgroundColor: "transparent !important" },
    },
  ".cm-tooltip.paraflow-math-tooltip": {
    color: "light-dark(#fff, #202122)",
    backgroundColor: tooltipBackground,
    border: "0",
    borderRadius: ".25em",
    overflow: "visible",
    boxSizing: "border-box",
    padding: ".25em .6em",
  },
  ".paraflow-math-tooltip-content": { display: "block" },
  ".paraflow-math-tooltip-content .katex": { color: "inherit" },
  ".cm-tooltip.paraflow-math-tooltip .cm-tooltip-arrow::before": {
    borderTopColor: tooltipBackground,
    borderBottomColor: tooltipBackground,
  },
  ".cm-tooltip.paraflow-math-tooltip .cm-tooltip-arrow::after": {
    border: "0",
  },
});
