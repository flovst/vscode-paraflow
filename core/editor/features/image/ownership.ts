import { Facet } from "@codemirror/state";
import type { ImageRange } from "./sourceModel";

export interface ImageResolutionDecision {
  readonly syntax: ImageRange;
  readonly uri: string | undefined;
}
export interface OwnedImage extends ImageRange {
  readonly active: boolean;
}
const noRanges: readonly OwnedImage[] = [];
const noDecisions: readonly ImageResolutionDecision[] = [];
export const imageOwnedRanges = Facet.define<
  readonly OwnedImage[],
  readonly OwnedImage[]
>({
  combine: (values) =>
    values.length === 0
      ? noRanges
      : values.length === 1
        ? values[0]
        : values.flat(),
});
export const imageResolutionDecisions = Facet.define<
  readonly ImageResolutionDecision[],
  readonly ImageResolutionDecision[]
>({
  combine: (values) =>
    values.length === 0
      ? noDecisions
      : values.length === 1
        ? values[0]
        : values.flat(),
});
