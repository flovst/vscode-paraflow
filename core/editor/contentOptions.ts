import { Facet } from "@codemirror/state";

export interface EditorContentOptions {
  commentDisplay: "editing" | "always";
  imageCenter: boolean;
  imageSourceReveal: boolean;
  htmlBreakMarkersEnabled: boolean;
  hardBreakMarkersEnabled: boolean;
  hideManagedMetadata: boolean;
  disableSelectedTextDrag: boolean;
  editLinksOnPlainClick: boolean;
  sourcePasteMode: "exact" | "smart";
  livePreviewPasteMode: "exact" | "smart";
  pasteCloseCodeFences: boolean;
}

export const DEFAULT_EDITOR_CONTENT_OPTIONS: Readonly<EditorContentOptions> = {
  commentDisplay: "editing",
  imageCenter: true,
  imageSourceReveal: true,
  htmlBreakMarkersEnabled: true,
  hardBreakMarkersEnabled: true,
  hideManagedMetadata: false,
  disableSelectedTextDrag: false,
  editLinksOnPlainClick: true,
  sourcePasteMode: "exact",
  livePreviewPasteMode: "smart",
  pasteCloseCodeFences: false,
};

export const editorContentOptions = Facet.define<
  EditorContentOptions,
  Readonly<EditorContentOptions>
>({
  combine: ([options]) => options ?? DEFAULT_EDITOR_CONTENT_OPTIONS,
});
