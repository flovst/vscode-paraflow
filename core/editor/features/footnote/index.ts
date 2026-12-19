import type { Extension } from "@codemirror/state";
import { footnoteBodyProjectionEnabled } from "../../livePreview";
import { createFootnotePresentationExtension } from "./presentation";
import { createFootnoteTooltipExtension } from "./tooltip";

export function createFootnoteLiveExtension(
  onError: (error: unknown) => void,
): Extension {
  return [
    footnoteBodyProjectionEnabled.of(true),
    createFootnotePresentationExtension(onError),
    createFootnoteTooltipExtension(),
  ];
}
