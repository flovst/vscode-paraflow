import type { Extension } from "@codemirror/state";
import { createCalloutNavigationExtension } from "./navigation";
import { createCalloutPresentationExtension } from "./presentation";
import { createCalloutSurfaceExtension } from "./surface";
import {
  createCalloutFoldingCommonExtension,
  createCalloutFoldingLiveExtension,
} from "./folding";

export function createCalloutLiveExtension(
  onError: (error: unknown) => void,
): Extension {
  return [
    createCalloutFoldingCommonExtension(),
    createCalloutFoldingLiveExtension(),
    createCalloutPresentationExtension(onError),
    createCalloutSurfaceExtension(),
    createCalloutNavigationExtension(onError),
  ];
}
