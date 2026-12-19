import { EditorView, ViewPlugin } from "@codemirror/view";
import type { Extension } from "@codemirror/state";
import { checkpointOrdinaryCompositionHistory } from "./interaction/ordinaryCompositionHistory";

export const EDITOR_INPUT_HANDOFF_EVENT = "paraflow-input-handoff";
export const EDITOR_INPUT_RECOVER_EVENT = "paraflow-input-recover";

interface InputParticipant {
  pending(): boolean;
  prepareToLeave(): void | Promise<void>;
}
export interface EditorInputCoordinator {
  register(participant: InputParticipant): () => void;
  pendingExcept(participant: InputParticipant): boolean;
  focus(participant: InputParticipant, focus: () => void): Promise<void>;
}
const coordinators = new WeakMap<object, EditorInputCoordinator>();

/** Obtain this in the host realm and pass it to each iframe's runtime. */
export function getEditorInputCoordinator(
  session: object,
): EditorInputCoordinator {
  let coordinator = coordinators.get(session);
  if (coordinator) return coordinator;
  const participants = new Set<InputParticipant>();
  let focusRequest = 0;
  coordinator = {
    register(participant) {
      participants.add(participant);
      return () => participants.delete(participant);
    },
    pendingExcept(participant) {
      return [...participants].some(
        (other) => other !== participant && other.pending(),
      );
    },
    async focus(participant, focus) {
      const request = ++focusRequest;
      await Promise.all(
        [...participants]
          .filter((other) => other !== participant)
          .map((other) => other.prepareToLeave()),
      );
      if (request === focusRequest && participants.has(participant)) focus();
    },
  };
  coordinators.set(session, coordinator);
  return coordinator;
}

interface CodeInputOwner {
  pending(view: EditorView): boolean;
  whenSettled(view: EditorView): Promise<void>;
}
export interface EditorInputHandoff {
  readonly extension: Extension;
  prepareToLeave(): void | Promise<void>;
  whenSettled(): void | Promise<void>;
  focus(isCurrent?: () => boolean): Promise<void>;
  destroy(): void;
}
interface CompositionLifetime {
  origin: HTMLElement;
  end(event: Event): void;
  rootInput: boolean;
  complete: Promise<void>;
  resolve(): void;
  reject(error: Error): void;
  from: number;
  to: number;
  ended: boolean;
  codeOwned: boolean;
  handoff: boolean;
  awaitingCode?: boolean;
  failure?: Error;
}

export function createEditorInputHandoff(
  coordinator: EditorInputCoordinator,
  options: {
    codeComposition: CodeInputOwner;
    checkpointOwner?(view: EditorView): boolean;
    focusView?(view: EditorView): void;
    onError(error: unknown): void;
  },
): EditorInputHandoff {
  let view: EditorView | undefined;
  let lifetime: CompositionLifetime | undefined;
  let destroyed = false;
  let timer: number | undefined;
  const participant: InputParticipant = {
    pending: () => lifetime !== undefined,
    prepareToLeave,
  };
  const unregister = coordinator.register(participant);
  function releaseCompletedOwner() {
    const owner = lifetime;
    if (
      owner?.ended &&
      (!owner.rootInput ||
        (owner.codeOwned && !options.codeComposition.pending(view!)))
    ) {
      owner.failure = undefined;
      finish(owner);
    }
  }
  function finish(owner: CompositionLifetime) {
    if (lifetime !== owner || owner.failure) return;
    if (options.checkpointOwner && !options.checkpointOwner(view!)) return;
    owner.origin.removeEventListener("compositionend", owner.end, true);
    lifetime = undefined;
    if (timer !== undefined)
      view!.dom.ownerDocument!.defaultView!.clearTimeout(timer);
    timer = undefined;
    owner.resolve();
  }
  function fail(error: Error, report = true) {
    const owner = lifetime;
    if (owner) {
      owner.failure = error;
      owner.reject(error);
    }
    if (report) options.onError(error);
  }
  function converged(owner: CompositionLifetime) {
    if (!owner.rootInput) return true;
    const current = view!;
    const text: string[] = [];
    const first = current.state.doc.lineAt(owner.from).number;
    const last = current.state.doc.lineAt(owner.to).number;
    for (let number = first; number <= last; number++) {
      const line = current.state.doc.line(number);
      const from = Math.max(owner.from, line.from);
      const to = Math.min(owner.to, line.to);
      if (from === to) {
        text.push("");
        continue;
      }
      const start = current.domAtPos(from, 1);
      const end = current.domAtPos(to, -1);
      const range = current.dom.ownerDocument!.createRange();
      range.setStart(start.node, start.offset);
      range.setEnd(end.node, end.offset);
      text.push(range.toString());
    }
    return (
      text.join("\n") === current.state.doc.sliceString(owner.from, owner.to)
    );
  }
  function checkpoint(owner: CompositionLifetime) {
    if (destroyed || lifetime !== owner || owner.failure || !owner.ended)
      return;
    if (owner.codeOwned && !options.codeComposition.pending(view!)) {
      finish(owner);
      return;
    }
    if (owner.codeOwned || options.codeComposition.pending(view!)) {
      owner.codeOwned = true;
      if (owner.awaitingCode) return;
      owner.awaitingCode = true;
      void options.codeComposition.whenSettled(view!).then(
        () => finish(owner),
        (error: Error) => fail(error, false),
      );
      return;
    }
    if (!converged(owner)) return;
    checkpointOrdinaryCompositionHistory(view!);
    finish(owner);
  }
  function schedule(owner: CompositionLifetime, delay: number) {
    const window = view!.dom.ownerDocument!.defaultView!;
    if (timer !== undefined) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = undefined;
      checkpoint(owner);
    }, delay);
  }
  function beginLeaving(owner: CompositionLifetime) {
    if (owner.handoff) return;
    owner.handoff = true;
    const window = owner.origin.ownerDocument!.defaultView!;
    owner.origin.dispatchEvent(
      new window.CustomEvent(EDITOR_INPUT_HANDOFF_EVENT, { bubbles: true }),
    );
  }
  function prepareToLeave(): void | Promise<void> {
    releaseCompletedOwner();
    const owner = lifetime;
    if (!owner) return;
    beginLeaving(owner);
    // An inactive document can retain activeElement. Do not blur that retained
    // target: native composition may still need it when the window returns.
    if (owner.origin.ownerDocument!.hasFocus() &&
        owner.origin.ownerDocument!.activeElement === owner.origin)
      owner.origin.blur();
    return owner.complete;
  }
  function focus(isCurrent: () => boolean = () => true): Promise<void> {
    if (destroyed) throw new Error("EDITOR_INPUT_HANDOFF_DESTROYED");
    if (!view) throw new Error("EDITOR_INPUT_VIEW_MISSING");
    return coordinator.focus(participant, () => {
      if (!isCurrent()) return;
      if (options.focusView) options.focusView(view!);
      else view!.focus();
    });
  }
  function destroy() {
    if (destroyed) return;
    releaseCompletedOwner();
    if (lifetime) throw new Error("EDITOR_INPUT_HANDOFF_PENDING");
    destroyed = true;
    unregister();
  }
  const extension = ViewPlugin.define((mounted) => {
    view = mounted;
    const document = mounted.dom.ownerDocument!;
    const window = document.defaultView!;
    const belongs = (event: Event) =>
      event.target instanceof window.Node &&
      mounted.dom.contains(event.target as Node);
    const start = (event: Event) => {
      if (!belongs(event)) return;
      releaseCompletedOwner();
      // A new native composition after a handoff proves the previous native
      // session ended, even if Chromium omitted compositionend during activation.
      // Let a nested source-backed input preserve its pending text explicitly.
      if (lifetime?.handoff && !lifetime.ended && !lifetime.rootInput && lifetime.origin === event.target) {
        const owner = lifetime;
        const detail = { recovered: false, continued: false };
        owner.origin.dispatchEvent(new window.CustomEvent(EDITOR_INPUT_RECOVER_EVENT, { detail }));
        // HTML projections retain their source lease and combine the preserved
        // preedit with the next native commit. Keep existing save waiters pending.
        if (detail.continued) { owner.handoff = false; return; }
        if (detail.recovered) { owner.ended = true; finish(owner); }
      }
      if (lifetime) {
        checkpoint(lifetime);
        if (lifetime) {
          fail(new Error("EDITOR_INPUT_COMPOSITION_OVERLAP"));
          return;
        }
      }
      let resolve!: () => void;
      let reject!: (error: Error) => void;
      const complete = new Promise<void>((yes, no) => {
        resolve = yes;
        reject = no;
      });
      void complete.catch(() => undefined);
      const selection = mounted.state.selection.main;
      lifetime = {
        origin: event.target as HTMLElement,
        end,
        rootInput: event.target === mounted.contentDOM,
        complete,
        resolve,
        reject,
        from: selection.from,
        to: selection.to,
        ended: false,
        codeOwned: options.codeComposition.pending(mounted),
        handoff: false,
      };
      lifetime.origin.addEventListener("compositionend", end, true);
    };
    const end = (event: Event) => {
      const owner = lifetime;
      if (!owner || owner.ended || event.target !== owner.origin) return;
      owner.ended = true;
      schedule(owner, owner.rootInput ? 50 : 0);
    };
    const input = (event: Event) => {
      const owner = lifetime;
      if (
        owner?.ended &&
        event.target === owner.origin &&
        !(event as InputEvent).isComposing
      )
        schedule(owner, 0);
    };
    const focusout = (event: Event) => {
      if (lifetime && event.target === lifetime.origin) beginLeaving(lifetime);
    };
    function focusAt(event: MouseEvent) {
      const target = event.target as HTMLElement;
      const input = target.closest(
        "input, textarea, button, [contenteditable=true]",
      ) as HTMLElement | null;
      if (input && input !== mounted.contentDOM) {
        input.focus();
        return;
      }
      const position = mounted.posAtCoords({
        x: event.clientX,
        y: event.clientY,
      });
      if (position !== null)
        mounted.dispatch({
          selection: {
            anchor: event.shiftKey
              ? mounted.state.selection.main.anchor
              : position,
            head: position,
          },
        });
      mounted.focus();
    }
    const pointerdown = (event: Event) => {
      if (!belongs(event) || !coordinator.pendingExcept(participant)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void coordinator
        .focus(participant, () => focusAt(event as MouseEvent))
        .catch(options.onError);
    };
    const focusin = (event: Event) => {
      if (!belongs(event) || !coordinator.pendingExcept(participant)) return;
      const target = event.target as HTMLElement;
      target.blur();
      void coordinator
        .focus(participant, () => target.focus())
        .catch(options.onError);
    };
    const click = (event: Event) => {
      if (!belongs(event) || !coordinator.pendingExcept(participant)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const target = event.target as HTMLElement;
      const mouse = event as MouseEvent;
      void coordinator
        .focus(participant, () => {
          focusAt(mouse);
          target.dispatchEvent(
            new window.MouseEvent("click", {
              bubbles: true,
              cancelable: true,
              clientX: mouse.clientX,
              clientY: mouse.clientY,
              button: mouse.button,
              buttons: mouse.buttons,
              detail: mouse.detail,
              shiftKey: mouse.shiftKey,
              ctrlKey: mouse.ctrlKey,
              metaKey: mouse.metaKey,
              altKey: mouse.altKey,
            }),
          );
        })
        .catch(options.onError);
    };
    const listeners = [
      ["compositionstart", start],
      ["compositionend", end],
      ["input", input],
      ["focusout", focusout],
      ["pointerdown", pointerdown],
      ["mousedown", pointerdown],
      ["focusin", focusin],
      ["click", click],
    ] as const;
    for (const [name, handler] of listeners)
      document.addEventListener(name, handler, true);
    return {
      update(update) {
        const owner = lifetime;
        if (!owner) return;
        owner.codeOwned ||= options.codeComposition.pending(mounted);
        if (!owner.codeOwned && update.docChanged) {
          owner.from = update.changes.mapPos(owner.from, -1);
          owner.to = update.changes.mapPos(owner.to, 1);
        }
        if (owner.ended) schedule(owner, 0);
      },
      destroy() {
        if (!destroyed) {
          destroyed = true;
          unregister();
          if (timer !== undefined) window.clearTimeout(timer);
          timer = undefined;
          const owner = lifetime;
          lifetime = undefined;
          if (owner) {
            owner.origin.removeEventListener("compositionend", owner.end, true);
            const error = new Error("EDITOR_INPUT_VIEW_DESTROYED");
            owner.reject(error);
          }
        }
        for (const [name, handler] of listeners)
          document.removeEventListener(name, handler, true);
        view = undefined;
      },
    };
  });
  // Observe native completion without blurring the owner after every IME word.
  return { extension, prepareToLeave, whenSettled: () => lifetime?.complete, focus, destroy };
}
