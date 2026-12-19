import { EditorView } from "@codemirror/view";
import { SOURCE_DELIMITER_COLOR } from "../../inlineSourceStyle";

export const FOOTNOTE_ACCENT = "var(--paraflow-source-link, LinkText)";
export const FOOTNOTE_RETURN_ARROW_SHAPE =
  "polygon(0 42%, 34% 8%, 44% 18%, 27% 35%, 75% 35%, 85% 40%, 93% 49%, 96% 60%, 96% 67%, 93% 78%, 85% 88%, 75% 92%, 40% 92%, 40% 79%, 73% 79%, 80% 75%, 83% 68%, 83% 60%, 80% 53%, 73% 48%, 27% 48%, 44% 65%, 34% 76%)";

export const footnoteTheme = EditorView.baseTheme({
  ".paraflow-footnote-reference": {
    fontFamily: "inherit",
    fontSize: ".75em",
    verticalAlign: "super",
    lineHeight: "0",
  },
  ".paraflow-footnote-definition": {
    color: "var(--paraflow-secondary, GrayText)",
    fontSize: ".875em",
  },
  ".cm-line.paraflow-footnote-paragraph-gap": {
    height:
      "var(--paraflow-body-paragraph-gap, var(--paraflow-paragraph-gap, .8em))",
    minHeight: "0",
    lineHeight: "0",
    paddingBlock: "0",
    overflow: "hidden",
  },
  ':root[data-paraflow-theme="github"] & .cm-line:has(.paraflow-footnote-definition) + .cm-line:has(.paraflow-footnote-header)':
    {
      paddingBlockStart: ".65em",
    },
  ':root[data-paraflow-theme="github"] & .cm-line:has(.paraflow-footnote-definition) + .paraflow-structural-gap:has(+ .cm-line .paraflow-footnote-header)':
    {
      height: ".65em",
    },
  ".paraflow-footnote-header": {
    fontFamily: "inherit",
    fontSize: "1em",
    verticalAlign: "baseline",
    lineHeight: "inherit",
  },
  ".paraflow-footnote-definition-id": {
    color: "var(--paraflow-secondary, GrayText)",
    fontWeight: "700",
  },
  ".paraflow-footnote-delimiter": {
    color: SOURCE_DELIMITER_COLOR,
  },
  ".paraflow-footnote-delimiter-hidden": { color: "transparent" },
  ".paraflow-footnote-reference-id, .paraflow-footnote-return": {
    color: FOOTNOTE_ACCENT,
    cursor: "pointer",
  },
  ".paraflow-footnote-return": {
    display: "inline-flex",
    alignItems: "center",
    gap: ".1em",
    blockSize: "1em",
    marginInlineStart: ".6em",
    fontSize: ".78em",
    verticalAlign: "baseline",
    userSelect: "none",
  },
  ".paraflow-footnote-return::before": {
    content: '""',
    inlineSize: ".8em",
    blockSize: ".8em",
    backgroundColor: "currentColor",
    clipPath: FOOTNOTE_RETURN_ARROW_SHAPE,
    forcedColorAdjust: "none",
  },
  ".paraflow-footnote-return::after": {
    content: "attr(data-footnote-occurrence)",
  },
  ".paraflow-footnote-reference-id:focus-visible, .paraflow-footnote-return:focus-visible":
    {
      outline: "1px solid currentColor",
      outlineOffset: "1px",
    },
  ".paraflow-footnote-diagnostic": {
    textDecoration: "underline dotted",
    textUnderlineOffset: "2px",
  },
  ".paraflow-footnote-flash": { backgroundColor: "rgba(127,127,127,.22)" },
  ".cm-tooltip.paraflow-footnote-tooltip": {
    whiteSpace: "pre-wrap",
    overflow: "auto",
    overflowWrap: "anywhere",
    boxSizing: "border-box",
    padding: ".5em .7em",
    color: "var(--paraflow-foreground, CanvasText)",
    backgroundColor: "var(--paraflow-background, Canvas)",
    border: "1px solid GrayText",
  },
  ".paraflow-footnote-status": {
    position: "absolute",
    width: "1px",
    height: "1px",
    overflow: "hidden",
    clipPath: "inset(50%)",
    whiteSpace: "nowrap",
  },
});
