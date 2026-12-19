import type { EditorState } from "@codemirror/state";
import type { PreviewTarget } from "../../preview/markdownRenderer";
import type { SourceLink, SourceLinkIndex } from "./sourceModel";

export interface EditorLinkRuntime {
  readonly token: object;
  index(state: EditorState): SourceLinkIndex;
  isActive(): boolean;
  openSource(link: SourceLink): void;
  openTarget(target: PreviewTarget): void;
}

export interface LinkGestureHit {
  readonly doc: object;
  readonly context: object;
  readonly owner: object;
  readonly kind: string;
  readonly from: number;
  readonly to: number;
  readonly destination: string | object;
}

export interface LinkGestureOptions<Hit extends LinkGestureHit> {
  readonly root: HTMLElement;
  ignoreEvent?(event: MouseEvent): boolean;
  openOnPlainClick?(): boolean;
  /** Release/click hits must prove the point is on this owner's actual surface. */
  hit(event: MouseEvent, phase: "press" | "release" | "click"): Hit | null;
  /** Includes current doc/context/owner, Live mode, visibility and host selection. */
  isCurrent(hit: Hit): boolean;
  isComposing(): boolean;
  /** Body roots contain external cell owners; containment alone is insufficient. */
  ownsFocus(target: EventTarget | null): boolean;
  /** Runs after recording the original hit; the caller owns selection handoff. */
  onPress(event: MouseEvent, hit: Hit, navigationIntent: boolean): void;
  open(hit: Hit): void;
}

export interface LinkGestureController {
  /** Called on doc/context replacement, reconfigure and mode leave, not selection. */
  cancel(): void;
  destroy(): void;
}

const replayedPresses = new WeakSet<MouseEvent>();

/** A modifier-neutral CM replay continues selection without starting a new press. */
export function markLinkGestureReplay<Event extends MouseEvent>(
  event: Event,
): Event {
  replayedPresses.add(event);
  return event;
}

function sameHit(left: LinkGestureHit, right: LinkGestureHit): boolean {
  return (
    left.doc === right.doc &&
    left.context === right.context &&
    left.owner === right.owner &&
    left.kind === right.kind &&
    left.from === right.from &&
    left.to === right.to &&
    left.destination === right.destination
  );
}

export function createLinkGestureController<Hit extends LinkGestureHit>(
  options: LinkGestureOptions<Hit>,
): LinkGestureController {
  const { root } = options;
  const document = root.ownerDocument!;
  const window = document.defaultView!;
  type Press = {
    readonly hit: Hit;
    readonly x: number;
    readonly y: number;
    readonly detail: number;
    readonly intent: boolean;
    dragged: boolean;
  };
  type Completed = {
    readonly press: Press;
    readonly hit: Hit;
    readonly x: number;
    readonly y: number;
    readonly trusted: boolean;
  };
  let alive = true;
  let generation = 0;
  let pending: Press | null = null;
  let completed: Completed | null = null;

  const cancel = (): void => {
    generation += 1;
    pending = null;
    completed = null;
  };
  const accepted = (hit: Hit): boolean =>
    alive && !options.isComposing() && options.isCurrent(hit);
  const moved = (event: MouseEvent, point: { x: number; y: number }): boolean =>
    Math.hypot(event.clientX - point.x, event.clientY - point.y) > 4;
  const navigationIntent = (event: MouseEvent): boolean =>
    !event.altKey &&
    (event.ctrlKey ||
      event.metaKey ||
      (!event.shiftKey && options.openOnPlainClick?.() === true));

  const press = (event: MouseEvent): void => {
    if (replayedPresses.has(event) || options.ignoreEvent?.(event)) return;
    cancel();
    if (event.button !== 0 || event.detail < 1 || options.isComposing()) return;
    const hit = options.hit(event, "press");
    if (!hit || !accepted(hit)) return;
    const intent = navigationIntent(event);
    pending = {
      hit,
      x: event.clientX,
      y: event.clientY,
      detail: event.detail,
      intent,
      dragged: false,
    };
    options.onPress(event, hit, intent);
  };
  const outsidePress = (event: MouseEvent): void => {
    if (options.ignoreEvent?.(event)) return;
    if (
      !replayedPresses.has(event) &&
      (!(event.target instanceof window.Node) ||
        !root.contains(event.target as Node))
    )
      cancel();
  };
  const move = (event: MouseEvent): void => {
    if (pending && moved(event, pending)) pending.dragged = true;
  };
  const release = (event: MouseEvent): void => {
    if (options.ignoreEvent?.(event)) return;
    if (event.button !== 0 || !pending) return;
    const down = pending;
    pending = null;
    completed = null;
    const hit = options.hit(event, "release");
    // Gecko resets mouseup.detail when source reveal removes the down target.
    // Click count comes from the press; the semantic hit identifies its release.
    if (
      !down.intent ||
      !navigationIntent(event) ||
      down.dragged ||
      moved(event, down) ||
      !hit ||
      !sameHit(down.hit, hit) ||
      !accepted(down.hit) ||
      !accepted(hit)
    )
      return;
    completed = {
      press: down,
      hit,
      x: event.clientX,
      y: event.clientY,
      trusted: event.isTrusted,
    };
    if (down.detail !== 1) return;
    const atRelease = generation;
    // The evidence above precedes native mouseup selection and projection changes.
    queueMicrotask(() => {
      if (generation === atRelease && accepted(down.hit) && accepted(hit))
        options.open(hit);
    });
  };
  const click = (event: MouseEvent): void => {
    if (options.ignoreEvent?.(event)) return;
    const release = completed;
    completed = null;
    if (
      !release ||
      event.button !== 0 ||
      event.detail !== release.press.detail ||
      event.isTrusted !== release.trusted ||
      !navigationIntent(event) ||
      moved(event, release) ||
      !accepted(release.hit)
    )
      return;
    const hit = options.hit(event, "click");
    if (!hit || !sameHit(hit, release.hit) || !accepted(hit)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const focusout = (event: FocusEvent): void => {
    if (!options.ownsFocus(event.relatedTarget)) cancel();
  };

  root.addEventListener("mousedown", press, true);
  root.addEventListener("focusout", focusout, true);
  root.addEventListener("compositionstart", cancel, true);
  document.addEventListener("mousedown", outsidePress, true);
  // Only mousedown starts a press; pointerdown invalidates an older mouse cycle.
  document.addEventListener("pointerdown", cancel, true);
  document.addEventListener("mousemove", move, true);
  document.addEventListener("mouseup", release, true);
  document.addEventListener("click", click, true);
  document.addEventListener("pointercancel", cancel, true);
  document.addEventListener("dragstart", cancel, true);
  window.addEventListener("blur", cancel);

  return {
    cancel,
    destroy() {
      alive = false;
      cancel();
      root.removeEventListener("mousedown", press, true);
      root.removeEventListener("focusout", focusout, true);
      root.removeEventListener("compositionstart", cancel, true);
      document.removeEventListener("mousedown", outsidePress, true);
      document.removeEventListener("pointerdown", cancel, true);
      document.removeEventListener("mousemove", move, true);
      document.removeEventListener("mouseup", release, true);
      document.removeEventListener("click", click, true);
      document.removeEventListener("pointercancel", cancel, true);
      document.removeEventListener("dragstart", cancel, true);
      window.removeEventListener("blur", cancel);
    },
  };
}
