import { EditorView } from "@codemirror/view";
import { CODE_FONT_FAMILY } from "../../themes/documentThemes";

export const CODE_BLOCK_STYLE = {
  fontFamily: `var(--paraflow-code-font, ${CODE_FONT_FAMILY})`,
  fontSize: "var(--paraflow-code-size, .9em)",
  lineHeight: "var(--paraflow-code-line-height, 1.6)",
  background:
    "var(--paraflow-code-background, color-mix(in srgb, currentColor 5%, transparent))",
  border:
    "var(--paraflow-code-border, color-mix(in srgb, currentColor 16%, transparent))",
  radius: "var(--paraflow-code-radius, 3px)",
  paddingStart: "var(--paraflow-code-padding-start, 8px)",
  paddingEnd: "var(--paraflow-code-padding-end, 6px)",
  textInset: ".65em",
  textEnd: ".65em",
  gutterStart: ".65em",
  gutterEnd: ".5em",
  frameInset: "1px",
  captionFont: ".8em/1.3 system-ui, sans-serif",
  muted:
    "color-mix(in srgb, var(--paraflow-foreground, CanvasText) 64%, var(--paraflow-background, Canvas))",
} as const;

export const BLOCK_CODE_FONT_FAMILY = `var(--paraflow-block-code-font, ${CODE_BLOCK_STYLE.fontFamily})`;

const rail = `inset 1px 0 ${CODE_BLOCK_STYLE.border}, inset -1px 0 ${CODE_BLOCK_STYLE.border}`;
const top = `inset 0 1px ${CODE_BLOCK_STYLE.border}`;
const bottom = `inset 0 -1px ${CODE_BLOCK_STYLE.border}`;

export const codeBlockTheme = EditorView.baseTheme({
  ".paraflow-code-measurement": {
    position: "absolute",
    width: "0",
    height: "0",
    overflow: "hidden",
    visibility: "hidden",
    pointerEvents: "none",
  },
  ".paraflow-code-ruler": { width: "max-content", whiteSpace: "pre" },
  ".cm-line.paraflow-code-row": {
    boxSizing: "border-box",
    maxWidth: "100%",
    position: "relative",
    "--paraflow-code-frame-start": "var(--paraflow-container-padding)",
    paddingLeft: `calc(var(--paraflow-code-frame-start) + ${CODE_BLOCK_STYLE.frameInset} + var(--paraflow-code-number-slot) + ${CODE_BLOCK_STYLE.textInset})`,
    paddingRight: `calc(${CODE_BLOCK_STYLE.frameInset} + ${CODE_BLOCK_STYLE.textEnd})`,
    fontFamily: BLOCK_CODE_FONT_FAMILY,
    fontSize: CODE_BLOCK_STYLE.fontSize,
    lineHeight: CODE_BLOCK_STYLE.lineHeight,
    fontWeight: "normal",
  },
  ".cm-line.paraflow-code-first": {
    paddingTop: `calc(${CODE_BLOCK_STYLE.frameInset} + ${CODE_BLOCK_STYLE.paddingStart})`,
  },
  ".cm-line.paraflow-code-last": {
    paddingBottom: `calc(${CODE_BLOCK_STYLE.frameInset} + ${CODE_BLOCK_STYLE.paddingEnd})`,
  },
  ".cm-line.paraflow-code-top-level": {
    "--paraflow-code-frame-start": "0px",
  },
  ".cm-line.paraflow-code-row::after": {
    content: '""',
    position: "absolute",
    inset: "0 0 0 var(--paraflow-code-frame-start)",
    // Keep paint behind CodeMirror's selection layer and container rails.
    zIndex: "-3",
    pointerEvents: "none",
    backgroundColor: CODE_BLOCK_STYLE.background,
    boxShadow: rail,
  },
  ".cm-line.paraflow-code-first::after": {
    boxShadow: `${rail}, ${top}`,
    borderStartStartRadius: CODE_BLOCK_STYLE.radius,
    borderStartEndRadius: CODE_BLOCK_STYLE.radius,
  },
  ".cm-line.paraflow-code-last::after": {
    boxShadow: `${rail}, ${bottom}`,
    borderEndStartRadius: CODE_BLOCK_STYLE.radius,
    borderEndEndRadius: CODE_BLOCK_STYLE.radius,
  },
  ".cm-line.paraflow-code-first.paraflow-code-last::after": {
    boxShadow: `${rail}, ${top}, ${bottom}`,
  },
  ".paraflow-code-number": {
    position: "absolute",
    left: `calc(var(--paraflow-code-frame-start) + ${CODE_BLOCK_STYLE.frameInset} + ${CODE_BLOCK_STYLE.gutterStart})`,
    width: `calc(var(--paraflow-code-number-slot) - ${CODE_BLOCK_STYLE.gutterStart} - ${CODE_BLOCK_STYLE.gutterEnd} - 1px)`,
    textAlign: "right",
    fontVariantNumeric: "tabular-nums",
    color: CODE_BLOCK_STYLE.muted,
    userSelect: "none",
    pointerEvents: "none",
  },
  '.cm-line.paraflow-code-row[data-code-numbered="true"]::after': {
    backgroundImage: `linear-gradient(${CODE_BLOCK_STYLE.border}, ${CODE_BLOCK_STYLE.border})`,
    backgroundPosition:
      "var(--paraflow-code-number-slot) var(--paraflow-code-divider-top, 0px)",
    backgroundSize:
      "1px calc(100% - var(--paraflow-code-divider-top, 0px) - var(--paraflow-code-divider-bottom, 0px))",
    backgroundRepeat: "no-repeat",
  },
  ".cm-line.paraflow-code-first[data-code-numbered]": {
    "--paraflow-code-divider-top": `calc(${CODE_BLOCK_STYLE.frameInset} + ${CODE_BLOCK_STYLE.paddingStart})`,
  },
  ".cm-line.paraflow-code-last[data-code-numbered]": {
    "--paraflow-code-divider-bottom": `calc(${CODE_BLOCK_STYLE.frameInset} + ${CODE_BLOCK_STYLE.paddingEnd})`,
  },
  ".paraflow-code-body": { fontFamily: "inherit" },
  ".paraflow-code-row .paraflow-list-marker": {
    position: "absolute",
    left: "var(--paraflow-list-marker-offset)",
    marginLeft: "0",
  },
  ".paraflow-code-nowrap .paraflow-code-clip": {
    display: "inline-block",
    contain: "inline-size",
    width: "100%",
    overflow: "hidden",
    verticalAlign: "top",
  },
  ".paraflow-code-nowrap .paraflow-code-body": {
    display: "inline-block",
    transform: "translateX(calc(-1 * var(--paraflow-code-offset)))",
    whiteSpace: "pre",
  },
  ".paraflow-code-scroll-shell": {
    height: "12px",
    maxWidth: "100%",
    backgroundRepeat: "no-repeat",
  },
  ".paraflow-code-scroll-shell[data-top-level]:not([data-overflow])": {
    height: "0",
    overflow: "hidden",
  },
  ".paraflow-code-scroll": {
    contain: "inline-size",
    overflowX: "auto",
    overflowY: "hidden",
    height: "12px",
    maxWidth: "100%",
    boxSizing: "border-box",
  },
  ".paraflow-code-scroll > div": { height: "1px" },
  ".paraflow-code-virtual": { display: "inline-block", minHeight: "1em" },
  ".paraflow-code-residual": { whiteSpace: "pre" },
  ".paraflow-code-wrap :is(.cm-widgetBuffer:has(+ .paraflow-code-number), .paraflow-code-number + .cm-widgetBuffer)":
    {
      // A gutter boundary buffer can claim the first visual row of a long word.
      position: "absolute",
    },
  ".paraflow-code-wrap .paraflow-code-body": {
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  ':root[data-paraflow-theme="github"] & .cm-line.paraflow-code-sibling-gap':
    {
      height: "15px",
      minHeight: "0",
      lineHeight: "0",
      paddingBlock: "0",
      overflow: "hidden",
    },
  ".paraflow-code-draft": { color: "GrayText" },
});
