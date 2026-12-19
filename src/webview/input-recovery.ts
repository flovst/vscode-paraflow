import type { InputCheckpoint, InputRecoveryMessage } from '../shared/input-recovery';

/** Capture preedit independently of the core's commit lifecycle, including nested cells. */
export function retainPendingInput(root: HTMLElement, snapshot: () => { source: string; anchor: number; head: number }, send: (message: InputRecoveryMessage) => void, lifecycle?: { start(): void; end(): void }) {
  const window = root.ownerDocument.defaultView!;
  let active: { origin: HTMLElement; checkpoint: InputCheckpoint } | undefined;
  const completed = new Set<string>();
  const belongs = (event: Event) => event.target instanceof window.HTMLElement && root.contains(event.target);
  const start = (event: CompositionEvent) => {
    if (!belongs(event)) return;
    // An interrupted composition keeps its own recovery copy when another starts.
    active = { origin: event.target as HTMLElement, checkpoint: { id: window.crypto.randomUUID(), ...snapshot(), text: '', surface: '' } };
    lifecycle?.start();
  };
  const update = (event: CompositionEvent) => {
    if (!active || event.target !== active.origin) return;
    const owner = active;
    owner.checkpoint = { ...owner.checkpoint, text: event.data ?? '' };
    queueMicrotask(() => {
      owner.checkpoint = { ...owner.checkpoint, surface: owner.origin.textContent ?? '' };
      send({ type: 'inputCheckpoint', checkpoint: owner.checkpoint });
    });
  };
  const end = (event: CompositionEvent) => {
    if (!active || event.target !== active.origin) return;
    update(event);
    completed.add(active.checkpoint.id);
    active = undefined;
    queueMicrotask(() => lifecycle?.end());
  };
  // Document capture sees compositionend even when the core immediately removes its cell.
  const document = root.ownerDocument;
  document.addEventListener('compositionstart', start, true);
  document.addEventListener('compositionupdate', update, true);
  document.addEventListener('compositionend', end, true);
  return {
    get composing() { return !!active; },
    settled(version: number) {
      if (!completed.size) return;
      send({ type: 'inputCommitted', ids: [...completed], version });
      completed.clear();
    },
    destroy() {
      document.removeEventListener('compositionstart', start, true);
      document.removeEventListener('compositionupdate', update, true);
      document.removeEventListener('compositionend', end, true);
    },
  };
}
