import {
  Transaction,
  type EditorSelection,
  type Text,
} from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { editorContentOptions } from "../../contentOptions";
import { imagePresentation } from "./presentation";
import { imageSourceSelection, type ImageSourceIndex } from "./sourceModel";

export function imageEditorVisible(view: EditorView): boolean {
  if (!view.dom.isConnected) return false;
  for (
    let element: HTMLElement | null = view.dom;
    element;
    element = element.parentElement as HTMLElement | null
  )
    if (element.hidden) return false;
  return true;
}
function composing(view: EditorView): boolean {
  return view.composing || view.compositionStarted;
}
function current(
  view: EditorView,
  index: ImageSourceIndex,
  image: number,
): boolean {
  const value = view.state.field(imagePresentation, false);
  return (
    value?.index === index &&
    view.state.facet(editorContentOptions).imageSourceReveal &&
    value.owned.some((entry) => entry.image === image) &&
    imageEditorVisible(view) &&
    !composing(view)
  );
}
export function revealImageSource(
  view: EditorView,
  index: ImageSourceIndex,
  image: number,
): boolean {
  if (!current(view, index, image)) return false;
  const selection = imageSourceSelection(index, image);
  view.dispatch({
    selection,
    scrollIntoView: true,
    annotations: Transaction.addToHistory.of(false),
  });
  if (!current(view, index, image) || !view.state.selection.eq(selection))
    return false;
  view.focus();
  return true;
}

interface PointerStart {
  readonly index: ImageSourceIndex;
  readonly image: number;
  readonly target: HTMLElement;
  readonly selection: EditorSelection;
  readonly x: number;
  readonly y: number;
  up: boolean;
}
interface KeyStart {
  readonly index: ImageSourceIndex;
  readonly doc: Text;
  readonly head: number;
  readonly key: string;
}
const controllers = new WeakMap<EditorView, ImageNavigation>();
function plain(event: MouseEvent | KeyboardEvent): boolean {
  return !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey;
}
function singleCaret(view: EditorView): boolean {
  return (
    view.state.selection.ranges.length === 1 && view.state.selection.main.empty
  );
}

class ImageNavigation {
  private pointer?: PointerStart;
  private key?: KeyStart;
  private observer?: MutationObserver;
  private timer?: number;
  private alive = true;
  private composition = false;
  private readonly document: Document;
  private readonly window: NonNullable<Document["defaultView"]>;
  constructor(
    readonly view: EditorView,
    readonly onError: (error: unknown) => void,
  ) {
    this.document = view.dom.ownerDocument!;
    this.window = this.document.defaultView!;
    controllers.set(view, this);
    this.document.addEventListener("mousemove", this.move);
    this.document.addEventListener("mouseup", this.up);
    this.document.addEventListener("dragstart", this.cancel);
    this.document.addEventListener("pointercancel", this.cancel);
    this.window.addEventListener("blur", this.cancel);
    view.contentDOM.addEventListener("blur", this.cancel);
    view.contentDOM.addEventListener(
      "compositionstart",
      this.compositionStart,
      true,
    );
    view.contentDOM.addEventListener(
      "compositionend",
      this.compositionEnd,
      true,
    );
    view.contentDOM.addEventListener("keydown", this.keyDown, true);
    view.contentDOM.addEventListener("keyup", this.keyUp, true);
  }
  private cancel = (): void => {
    this.pointer = undefined;
    this.key = undefined;
    if (this.timer !== undefined) this.window.clearTimeout(this.timer);
    this.timer = undefined;
    this.observer?.disconnect();
    this.observer = undefined;
  };
  private observe(): void {
    const observer: MutationObserver = new this.window.MutationObserver(() =>
      this.cancel(),
    );
    this.observer = observer;
    observer.observe(this.view.dom.parentElement!, {
      attributes: true,
      attributeFilter: ["hidden"],
    });
  }
  private flushHidden(): void {
    if (this.observer?.takeRecords().length) this.cancel();
  }
  private compositionStart = (): void => {
    this.composition = true;
    this.cancel();
  };
  private compositionEnd = (): void => {
    this.composition = false;
    this.cancel();
  };
  private valid(index: ImageSourceIndex, image: number): boolean {
    return this.alive && !this.composition && current(this.view, index, image);
  }
  private attempt(index: ImageSourceIndex, image: number): void {
    try {
      revealImageSource(this.view, index, image);
    } catch (error) {
      this.onError(error);
    }
  }
  down(
    event: MouseEvent,
    target: HTMLElement,
    index: ImageSourceIndex,
    image: number,
    button: boolean,
  ): void {
    this.cancel();
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.detail !== 1 ||
      !plain(event) ||
      !this.valid(index, image) ||
      (!button && !singleCaret(this.view))
    )
      return;
    this.pointer = {
      index,
      image,
      target,
      selection: this.view.state.selection,
      x: event.clientX,
      y: event.clientY,
      up: false,
    };
    this.observe();
    // Keep native focus on CM while pressing the clickable image.
    event.preventDefault();
  }
  private move = (event: MouseEvent): void => {
    const start = this.pointer;
    if (
      start &&
      Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4
    )
      this.cancel();
  };
  private up = (event: MouseEvent): void => {
    const start = this.pointer;
    if (!start) return;
    if (
      event.target !== start.target ||
      event.button !== 0 ||
      !plain(event) ||
      Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4
    ) {
      this.cancel();
      return;
    }
    start.up = true;
    this.timer = this.window.setTimeout(this.cancel, 0);
  };
  click(
    event: MouseEvent,
    target: HTMLElement,
    index: ImageSourceIndex,
    image: number,
    button: boolean,
  ): void {
    this.flushHidden();
    const start = this.pointer;
    const keyboard = button && event.detail === 0;
    const accepted =
      !event.defaultPrevented &&
      event.button === 0 &&
      plain(event) &&
      this.valid(index, image) &&
      (keyboard ||
        (event.detail === 1 &&
          start?.up &&
          start.target === target &&
          start.index === index &&
          start.image === image &&
          Math.hypot(event.clientX - start.x, event.clientY - start.y) <= 4 &&
          (button ||
            (singleCaret(this.view) &&
              this.view.state.selection.eq(start.selection)))));
    this.cancel();
    if (accepted) {
      event.preventDefault();
      this.attempt(index, image);
    }
  }
  private keyDown = (event: KeyboardEvent): void => {
    this.cancel();
    const value = this.view.state.field(imagePresentation);
    if (
      event.target !== this.view.contentDOM ||
      !this.view.state.facet(editorContentOptions).imageSourceReveal ||
      !/^Arrow(?:Left|Right|Up|Down)$/.test(event.key) ||
      !plain(event) ||
      !singleCaret(this.view) ||
      !imageEditorVisible(this.view) ||
      this.composition ||
      composing(this.view) ||
      !value.index
    )
      return;
    this.key = {
      index: value.index,
      doc: this.view.state.doc,
      head: this.view.state.selection.main.head,
      key: event.key,
    };
    this.observe();
  };
  private keyUp = (event: KeyboardEvent): void => {
    this.flushHidden();
    const start = this.key;
    this.cancel();
    if (
      !start ||
      event.target !== this.view.contentDOM ||
      event.key !== start.key ||
      !plain(event) ||
      start.doc !== this.view.state.doc ||
      !singleCaret(this.view)
    )
      return;
    const value = this.view.state.field(imagePresentation),
      head = this.view.state.selection.main.head;
    if (value.index !== start.index) return;
    const target = value.owned.find(({ image }) => {
      const block = start.index.images[image].block;
      return (
        (start.head < block.from || start.head > block.to) &&
        block.from <= head &&
        head <= block.to
      );
    });
    if (target && this.valid(start.index, target.image))
      this.attempt(start.index, target.image);
  };
  update(update: ViewUpdate): void {
    if (
      update.docChanged ||
      update.transactions.some((tr) => tr.reconfigured) ||
      update.startState.field(imagePresentation).index !==
        update.state.field(imagePresentation).index
    )
      this.cancel();
  }
  detach(target: HTMLElement): void {
    if (this.pointer?.target === target) this.cancel();
  }
  destroy(): void {
    this.alive = false;
    this.cancel();
    controllers.delete(this.view);
    this.document.removeEventListener("mousemove", this.move);
    this.document.removeEventListener("mouseup", this.up);
    this.document.removeEventListener("dragstart", this.cancel);
    this.document.removeEventListener("pointercancel", this.cancel);
    this.window.removeEventListener("blur", this.cancel);
    this.view.contentDOM.removeEventListener("blur", this.cancel);
    this.view.contentDOM.removeEventListener(
      "compositionstart",
      this.compositionStart,
      true,
    );
    this.view.contentDOM.removeEventListener(
      "compositionend",
      this.compositionEnd,
      true,
    );
    this.view.contentDOM.removeEventListener("keydown", this.keyDown, true);
    this.view.contentDOM.removeEventListener("keyup", this.keyUp, true);
  }
}
export function attachImageWidget(
  view: EditorView,
  imageElement: HTMLImageElement,
  buttonElement: HTMLButtonElement,
  index: ImageSourceIndex,
  image: number,
): () => void {
  const cleanups = [imageElement, buttonElement].map((target: HTMLElement, i) => {
    const down = (event: MouseEvent) => {
      if (event.target === target)
        controllers.get(view)?.down(event, target, index, image, i === 1);
    };
    const click = (event: MouseEvent) => {
      if (event.target === target)
        controllers.get(view)?.click(event, target, index, image, i === 1);
    };
    target.addEventListener("mousedown", down);
    target.addEventListener("click", click);
    return () => {
      controllers.get(view)?.detach(target);
      target.removeEventListener("mousedown", down);
      target.removeEventListener("click", click);
    };
  });
  return () => cleanups.forEach((cleanup) => cleanup());
}
export function createImageNavigationExtension(
  onError: (error: unknown) => void,
): ViewPlugin<ImageNavigation> {
  return ViewPlugin.define((view) => new ImageNavigation(view, onError));
}
