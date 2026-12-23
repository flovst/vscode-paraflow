/** Never test synchronization before the input owner has committed its draft. */
export async function prepareCommand(prepare: () => void | Promise<void>, settled: () => Promise<boolean>, run: () => void) {
  await prepare();
  if (await settled()) run();
}

// A preceding native save can clear isDirty after the next edit has already
// reached the extension host. Only the originating panel can identify that edit.
export function needsSettledSave(document: {version: number; isClosed: boolean; isDirty: boolean},
  settledVersion: number, editAfterBlur: number | undefined) {
  return !document.isClosed && document.version === settledVersion &&
    (document.isDirty || editAfterBlur === settledVersion);
}

/** A recovery receipt authorizes only the exact text successfully preserved. */
export class RecoveryGuard {
  private serial = 0;
  private request?: { id: string; text: string };
  private preserved?: string;
  begin(text: string) { return this.request = { id: String(++this.serial), text }; }
  acknowledge(id: string) {
    if (this.request?.id !== id) return;
    this.preserved = this.request.text;
    this.request = undefined;
  }
  canReload(text: string) { return this.preserved === text; }
  reset() { this.preserved = undefined; this.request = undefined; }
}
