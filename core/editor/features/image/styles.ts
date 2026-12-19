import { EditorView } from "@codemirror/view";

export const imageTheme = EditorView.theme({
  ".paraflow-image-preview": {
    display: "block",
    boxSizing: "border-box",
    maxWidth: "100%",
    margin: "0",
    padding: "0",
    border: "0",
    background: "none",
    color: "inherit",
    font: "inherit",
  },
  ".paraflow-image-centered": { marginInline: "auto", width: "fit-content" },
  "button.paraflow-image-preview": { cursor: "pointer" },
  ".paraflow-image-companion": { paddingTop: "8px" },
  ".paraflow-image-preview img": {
    display: "block",
    maxWidth: "100%",
    height: "auto",
  },
  ".paraflow-image-preview:focus-visible": {
    outline: "2px solid LinkText",
    outlineOffset: "2px",
  },
  ".paraflow-image-preview > span": { pointerEvents: "none" },
});
