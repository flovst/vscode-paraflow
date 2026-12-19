import type { Extension } from "@codemirror/state";
import type { MermaidPreviewRenderer } from "../mermaidPreview";
import {
  DEFAULT_EDITOR_BLOCK_DISPLAY,
  type EditorBlockDisplaySettings,
} from "../blockDisplay";

import {
  livePreviewExtension,
  livePreviewMarkdownSupport,
  type LivePreviewDependencies,
} from "../livePreview";
import { createExactPasteExtension } from "../interaction/exactPaste";
import {
  createParagraphKeymapExtension,
  createParagraphPresentationExtension,
  createParagraphStateExtension,
} from "./paragraph";
import {
  createHeadingEditingExtension,
  createHeadingStateExtension,
} from "./heading";
import { createLineBreakExtension } from "./lineBreak";
import { createThematicBreakExtension } from "./thematicBreak";
import {
  createStructuredListCommonExtension,
  createStructuredListEditingExtension,
} from "./structuredList";
import {
  createQuoteCommonExtension,
  createQuoteEditingExtension,
} from "./quote";
import {
  createCodeBlockCommonExtension,
  createCodeBlockEditingExtension,
} from "./codeBlock";
import { createCodeBlockPresentationExtension } from "./codeBlock/presentation";
import { createMermaidLiveExtension } from "./codeBlock/mermaidPreview";
import { createCodeLanguageControlExtension } from "./codeBlock/languageControl";
import { createCodeBlockHighlightExtension } from "./codeBlock/highlight";
import { createMathCommonExtension, createMathEditingExtension } from "./math";
import { createMathPresentationExtension } from "./math/presentation";
import { createMathTooltipExtension } from "./math/tooltip";
import { createFootnoteLiveExtension } from "./footnote";
import { createImageLiveExtension } from "./image";
import { createCalloutLiveExtension } from "./callout";
import { createCalloutFoldingCommonExtension } from "./callout/folding";
import { sourceCalloutFolding } from "./callout/sourceFolding";
import {
  hideManagedMetadata,
  metadataPresentation,
} from "./metadataPresentation";
import { commentPresentation } from "./commentPresentation";
import { sourceKeyboard } from "./sourceKeyboard";
import { blockMove } from "./blockMove";
import { adjacentBlockEditing } from "./adjacentBlockEditing";

export function editorFeatures(
  mode: "source" | "live",
  onError: (error: unknown) => void,
  preview: LivePreviewDependencies = { imageUri: () => undefined },
  mermaid?: MermaidPreviewRenderer,
  blockDisplay: EditorBlockDisplaySettings = DEFAULT_EDITOR_BLOCK_DISPLAY,
): Extension {
  if (mode === "source")
    return [
      sourceKeyboard,
      sourceCalloutFolding,
      createCalloutFoldingCommonExtension(),
      createParagraphStateExtension(),
      createHeadingStateExtension(),
      createStructuredListCommonExtension(),
      createQuoteCommonExtension(),
      createCodeBlockCommonExtension(),
      createCodeBlockHighlightExtension(),
      createMathCommonExtension(),
      livePreviewMarkdownSupport(),
      hideManagedMetadata,
      createExactPasteExtension(onError, undefined, undefined, "source"),
    ];
  return [
    blockMove,
    adjacentBlockEditing,
    createCalloutFoldingCommonExtension(),
    createParagraphStateExtension(),
    livePreviewMarkdownSupport(),
    hideManagedMetadata,
    metadataPresentation,
    commentPresentation,
    blockDisplay.mathPreview
      ? [
          createMathEditingExtension(onError),
          createMathPresentationExtension(),
          createMathTooltipExtension(),
        ]
      : createMathCommonExtension(),
    createFootnoteLiveExtension(onError),
    createImageLiveExtension(preview, onError),
    createCalloutLiveExtension(onError),
    createCodeBlockEditingExtension(onError),
    createCodeBlockPresentationExtension(),
    mermaid && blockDisplay.mermaidPreview
      ? createMermaidLiveExtension(mermaid)
      : [],
    createCodeBlockHighlightExtension(),
    createCodeLanguageControlExtension(onError),
    createQuoteEditingExtension(onError),
    createStructuredListEditingExtension(onError),
    createHeadingEditingExtension(),
    createParagraphKeymapExtension(),
    createParagraphPresentationExtension(),
    createLineBreakExtension(),
    createThematicBreakExtension(),
    livePreviewExtension(preview),
  ];
}
