import type { OutlineSectionMove } from "./outlineSection";

export interface EditorOutlineHeading {
  readonly level: number;
  readonly label: string;
  readonly position: number;
  readonly movable?: false;
}

export interface EditorOutlineSnapshot {
  readonly headings: readonly EditorOutlineHeading[];
  readonly position?: number;
  readonly moveEnabled?: boolean;
}

export interface EditorOutlineSource {
  watch(listener: (snapshot: EditorOutlineSnapshot) => void): () => void;
  navigate(position: number): void;
  moveSection?(move: OutlineSectionMove): void;
  cancelNavigation?(): void;
}

export function createEditorOutlineSource(
  viewport: HTMLElement,
  read: (scrolled: boolean) => EditorOutlineSnapshot,
  navigate: EditorOutlineSource["navigate"],
  moveSection?: EditorOutlineSource["moveSection"],
  cancelNavigation?: EditorOutlineSource["cancelNavigation"],
) {
  const win = viewport.ownerDocument!.defaultView!;
  let listener: ((snapshot: EditorOutlineSnapshot) => void) | undefined;
  let frame: number | undefined;
  let scrolled = false;
  const refresh = () => {
    if (!listener || frame !== undefined) return;
    frame = win.requestAnimationFrame(() => {
      frame = undefined;
      const snapshot = read(scrolled);
      scrolled = false;
      listener?.(snapshot);
    });
  };
  const onScroll = () => {
    scrolled = true;
    refresh();
  };
  const stop = () => {
    cancelNavigation?.();
    listener = undefined;
    if (frame !== undefined) win.cancelAnimationFrame(frame);
    frame = undefined;
    scrolled = false;
    viewport.removeEventListener("scroll", onScroll);
  };
  const outline: EditorOutlineSource = {
    watch(next) {
      listener = next;
      scrolled = true;
      viewport.addEventListener("scroll", onScroll, { passive: true });
      refresh();
      return stop;
    },
    navigate,
    moveSection,
    cancelNavigation,
  };
  return { outline, refresh, stop };
}

export const outlineHeadingInset = 10;

export function createOutlineScroller(viewport: HTMLElement) {
  const window = viewport.ownerDocument!.defaultView!;
  const scrollIntents = ["wheel", "pointerdown", "keydown", "touchstart"];
  let frame: number | undefined;

  function cancel() {
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    frame = undefined;
    for (const type of scrollIntents)
      viewport.removeEventListener(type, cancel, true);
  }

  return {
    cancel,
    scrollTo(headingOffset: () => number, finish: () => void) {
      cancel();
      const start = viewport.scrollTop;
      const destination = () =>
        Math.min(
          Math.max(0, viewport.scrollHeight - viewport.clientHeight),
          Math.max(0, headingOffset() - outlineHeadingInset),
        );
      if (
        window.matchMedia("(prefers-reduced-motion: reduce)")!.matches ||
        Math.abs(start - destination()) < 1
      ) {
        viewport.scrollTop = destination();
        finish();
        return;
      }
      for (const type of scrollIntents)
        viewport.addEventListener(type, cancel, {
          capture: true,
          passive: true,
        });

      const startTime = window.performance!.now();
      const advance = (time: number) => {
        const fraction = Math.min(1, (time - startTime) / 500);
        const eased = (1 - Math.cos(Math.PI * fraction)) / 2;
        viewport.scrollTop = start + (destination() - start) * eased;
        if (fraction < 1) {
          frame = window.requestAnimationFrame(advance);
        } else {
          cancel();
          finish();
        }
      };
      frame = window.requestAnimationFrame(advance);
    },
  };
}
