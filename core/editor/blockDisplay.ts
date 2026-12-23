import { Facet } from "@codemirror/state";
import { Decoration, EditorView } from "@codemirror/view";
import { defaultMathPreferences, type MathPreferences } from "../markdown/mathSequence";

// CodeMirror uses short, unmarked text to estimate the document line height.
// Keep metadata and indented separators out of the body text sample.
export const nonBodyText = Decoration.mark({});

export const MATH_SOURCE_PALETTES = [
  "theme",
  "one-light",
  "solarized",
  "light-plus",
  "typora",
] as const;

export interface EditorBlockDisplaySettings {
  math: MathPreferences;
  mathSourcePalette: (typeof MATH_SOURCE_PALETTES)[number];
  calloutStyle: "default" | "obsidian";
  detailsHoverBackground: boolean;
  subscript: boolean;
  superscript: boolean;
  htmlBlocks: boolean;
  mathPreview: boolean;
  mermaidPreview: boolean;
  footnoteHideDefinitionMarkers: boolean;
}

export const DEFAULT_EDITOR_BLOCK_DISPLAY: Readonly<EditorBlockDisplaySettings> =
  {
    math: defaultMathPreferences,
    mathSourcePalette: "typora",
    calloutStyle: "default",
    detailsHoverBackground: true,
    subscript: true,
    superscript: true,
    htmlBlocks: true,
    mathPreview: true,
    mermaidPreview: true,
    footnoteHideDefinitionMarkers: true,
  };

export const editorBlockDisplay = Facet.define<
  EditorBlockDisplaySettings,
  EditorBlockDisplaySettings
>({
  combine: (values) => values[0] ?? DEFAULT_EDITOR_BLOCK_DISPLAY,
});

export function blockDisplayExtension(settings: EditorBlockDisplaySettings) {
  return [
    editorBlockDisplay.of(settings),
    EditorView.editorAttributes.of({
      "data-paraflow-math-source-palette": settings.mathSourcePalette,
      "data-paraflow-callout-style": settings.calloutStyle,
      "data-paraflow-details-hover": String(settings.detailsHoverBackground),
    }),
  ];
}
