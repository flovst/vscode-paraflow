/** A recovery copy of native preedit, never an instruction to edit the source. */
export interface InputCheckpoint {
  id: string;
  source: string;
  text: string;
  surface: string;
  anchor: number;
  head: number;
}
export type InputRecoveryMessage =
  | { type: 'inputCheckpoint'; checkpoint: InputCheckpoint }
  | { type: 'inputCommitted'; ids: string[]; version: number };

export function validCheckpoint(value: unknown): value is InputCheckpoint {
  if (!value || typeof value !== 'object') return false;
  const c = value as InputCheckpoint;
  return typeof c.id === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(c.id) &&
    typeof c.source === 'string' && typeof c.text === 'string' && typeof c.surface === 'string' &&
    Number.isSafeInteger(c.anchor) && Number.isSafeInteger(c.head) &&
    c.anchor >= 0 && c.head >= 0 && c.anchor <= c.source.length && c.head <= c.source.length;
}

/** Serialize writes and acknowledgements so a slow write cannot resurrect a cleared copy. */
export class InputRecoveryQueue {
  private tail: Promise<void> = Promise.resolve();
  private pending = new Set<string>();
  constructor(private write: (checkpoint: InputCheckpoint) => Promise<void>, private remove: (id: string) => Promise<void>) {}
  save(checkpoint: InputCheckpoint): Promise<void> {
    this.pending.add(checkpoint.id);
    return this.enqueue(() => this.write(checkpoint));
  }
  committed(ids: readonly string[]): Promise<void> {
    const own = ids.filter(id => this.pending.has(id));
    return this.enqueue(async () => {
      for (const id of own) { await this.remove(id); this.pending.delete(id); }
    });
  }
  private enqueue(run: () => Promise<void>) {
    const operation = this.tail.then(run);
    this.tail = operation.catch(() => undefined);
    return operation;
  }
}
