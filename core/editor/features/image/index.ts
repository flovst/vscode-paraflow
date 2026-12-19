import type { Extension } from "@codemirror/state";
import type { LivePreviewDependencies } from "../../livePreview";
import { createInlineRevealPointerExtension } from "../../interaction/inlineReveal";
import { createImagePresentationExtension } from "./presentation";
import { createImageNavigationExtension } from "./navigation";
import { imageTheme } from "./styles";

export function createImageLiveExtension(
  preview: LivePreviewDependencies,
  onError: (error: unknown) => void,
): Extension {
  return [
    createInlineRevealPointerExtension(),
    createImagePresentationExtension(preview),
    imageTheme,
    createImageNavigationExtension(onError),
  ];
}
