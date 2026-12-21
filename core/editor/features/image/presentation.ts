import {
  Facet,
  StateField,
  type EditorState,
  type Extension,
  type Range,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  WidgetType,
  type DecorationSet,
} from "@codemirror/view";
import type { LivePreviewDependencies } from "../../livePreview";
import { editorContentOptions } from "../../contentOptions";
import { inlineRevealPointerHeld } from "../../interaction/inlineReveal";
import { imageContext } from "./context";
import { attachImageWidget, imageEditorVisible } from "./navigation";
import {
  imageOwnedRanges,
  imageResolutionDecisions,
  type ImageResolutionDecision,
} from "./ownership";
import type { ImageRange, ImageSourceIndex } from "./sourceModel";

interface ImagePresentation {
  readonly index: ImageSourceIndex | null;
  readonly decisions: readonly ImageResolutionDecision[];
  readonly owned: readonly { readonly image: number; readonly uri: string }[];
  readonly ownedRanges: readonly ImageRange[];
  readonly active: readonly number[];
  readonly decorations: DecorationSet;
  readonly reveal: boolean;
  readonly center: boolean;
}
const dependencies = Facet.define<
  LivePreviewDependencies,
  LivePreviewDependencies
>({ combine: (values) => values[0] });
const batchDependencies = new WeakMap<
  ImagePresentation,
  LivePreviewDependencies
>();
const cleanup = new WeakMap<HTMLElement, () => void>();

class ImageWidget extends WidgetType {
  constructor(
    readonly index: ImageSourceIndex,
    readonly image: number,
    readonly uri: string,
    readonly companion: boolean,
    readonly reveal: boolean,
    readonly center: boolean,
  ) {
    super();
  }
  eq(other: ImageWidget): boolean {
    return (
      this.index === other.index &&
      this.image === other.image &&
      this.uri === other.uri &&
      this.companion === other.companion &&
      this.reveal === other.reveal &&
      this.center === other.center
    );
  }
  toDOM(view: EditorView): HTMLElement {
    const document = view.dom.ownerDocument!;
    const button = this.reveal ? document.createElement("button") : null;
    const dom = button ?? document.createElement("div");
    dom.className =
      "paraflow-image-preview" +
      (this.companion ? " paraflow-image-companion" : "") +
      (this.center ? " paraflow-image-centered" : "");
    const image = document.createElement("img");
    const { altText, width } = this.index.images[this.image];
    image.dataset.paraflowPath = this.index.images[this.image].resourceSource;
    image.alt = altText;
    if (width !== undefined) image.width = width;
    image.draggable = false;
    const status = document.createElement("span");
    status.hidden = true;
    if (button) {
      button.type = "button";
      button.setAttribute("aria-label", "Show image source");
      button.title = button.getAttribute("aria-label")!;
    }
    dom.append(image, status);
    let alive = true;
    const measure = () => {
      if (alive && imageEditorVisible(view)) view.requestMeasure();
    };
    const error = () => {
      if (!alive) return;
      image.removeAttribute("src");
      status.textContent = "Image unavailable";
      status.hidden = false;
      measure();
    };
    image.addEventListener("load", measure);
    image.addEventListener("error", error);
    const detach = button
      ? attachImageWidget(view, image, button, this.index, this.image)
      : undefined;
    cleanup.set(dom, () => {
      alive = false;
      detach?.();
      image.removeEventListener("load", measure);
      image.removeEventListener("error", error);
      image.removeAttribute("src");
    });
    image.src = this.uri;
    return dom;
  }
  ignoreEvent(): boolean {
    return true;
  }
  destroy(dom: HTMLElement): void {
    cleanup.get(dom)!();
    cleanup.delete(dom);
  }
}

function build(
  state: EditorState,
  previous?: ImagePresentation,
): ImagePresentation {
  const index = imageContext(state),
    preview = state.facet(dependencies);
  const { imageSourceReveal: reveal, imageCenter: center } =
    state.facet(editorContentOptions);
  const sameBatch =
    previous?.index === index && batchDependencies.get(previous) === preview;
  const decisions = sameBatch
    ? previous.decisions
    : (index?.images.map((image) => ({
        syntax: image.syntax,
        uri: image.wiki
          ? preview.imageUri(image.resourceSource, "wiki")
          : preview.imageUri(image.resourceSource),
      })) ?? []);
  const owned = sameBatch
    ? previous.owned
    : decisions.flatMap((decision, image) =>
        decision.uri === undefined ? [] : [{ image, uri: decision.uri }],
      );
  let ownedRanges = sameBatch
    ? previous.ownedRanges
    : owned.map((entry) => index!.images[entry.image].syntax);
  if (
    previous &&
    ownedRanges.length === previous.ownedRanges.length &&
    ownedRanges.every(
      (range, i) =>
        range.from === previous.ownedRanges[i].from &&
        range.to === previous.ownedRanges[i].to,
    )
  )
    ownedRanges = previous.ownedRanges;
  const active =
    previous?.index === index && state.field(inlineRevealPointerHeld)
      ? previous.active
      : owned.flatMap(({ image }) => {
          const block = index!.images[image].block;
          return state.selection.ranges.some((range) =>
            range.empty
              ? block.from <= range.head && range.head <= block.to
              : range.from < block.to && block.from < range.to,
          )
            ? [image]
            : [];
        });
  let decorations = previous?.decorations;
  if (
    !sameBatch ||
    !previous ||
    reveal !== previous.reveal ||
    center !== previous.center ||
    active.length !== previous.active.length ||
    active.some((value, i) => value !== previous.active[i])
  ) {
    const ranges: Range<Decoration>[] = owned.map(({ image, uri }) => {
      const block = index!.images[image].block,
        companion = active.includes(image),
        widget = new ImageWidget(index!, image, uri, companion, reveal, center);
      return companion
        ? Decoration.widget({ block: true, side: 1, widget }).range(block.to)
        : Decoration.replace({ block: true, widget }).range(
            block.from,
            block.to,
          );
    });
    decorations = Decoration.set(ranges, true);
  }
  const value = {
    index,
    decisions,
    owned,
    ownedRanges,
    active,
    decorations: decorations!,
    reveal,
    center,
  };
  batchDependencies.set(value, preview);
  return value;
}
export const imagePresentation = StateField.define<ImagePresentation>({
  create: (state) => build(state),
  update: (value, tr) => build(tr.state, value),
  provide: (field) => [
    EditorView.decorations.from(field, (value) => value.decorations),
    imageOwnedRanges.from(field, (value) => value.ownedRanges),
    imageResolutionDecisions.from(field, (value) => value.decisions),
  ],
});
export function createImagePresentationExtension(
  preview: LivePreviewDependencies,
): Extension {
  return [dependencies.of(preview), imagePresentation];
}
