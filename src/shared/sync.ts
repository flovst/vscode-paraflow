import type { ParaFlowMode, ViewPosition } from './modes';
import type { InputRecoveryMessage } from './input-recovery';
import type { StatusMenuAction } from './status-menu';
export interface Snapshot { text: string; version: number; eol: '\n' | '\r\n'; ack?: string; rejected?: string; error?: string }
export interface Edit { type: 'edit'; id: string; baseVersion: number; from: number; to: number; insert: string }
export const hostCommands = ['save', 'undo', 'redo', 'sourceBeside'] as const;
export type HostCommand = typeof hostCommands[number];
export function isHostCommand(value: unknown): value is HostCommand {
  return hostCommands.some(command => command === value);
}
export interface TestResult { type: 'testResult'; id: string; text: string; error?: string }
export interface MenuRequest { type: 'menu'; id: string; items: { id: string; label: string; description?: string }[] }
export type ClientMessage = { type: 'attachmentBytes'; id: string; data?: ArrayBuffer; error?: string } | import('./attachments').AttachmentRequest | { type: 'attachmentWarning'; message: string } | Edit | TestResult | MenuRequest | StatusMenuAction | InputRecoveryMessage | { type: 'contentFocus'; focused: boolean; format?: boolean } | { type: 'modeRejected'; requestId: number; error: string } | { type: 'mode'; mode: ParaFlowMode; view?: ViewPosition } | { type: 'ready' | 'mounted' } | { type: 'inputSettled'; version: number; requestId?: string; error?: string } | { type: 'command'; command: HostCommand; requestId?: string } | { type: 'recover'; text: string; id: string; compare?: boolean } | { type: 'selection'; anchor: number; head: number; version: number; conflict: boolean; view?: ViewPosition; selectedText?: string } | { type: 'openLink'; href: string; wiki?: boolean } | { type: 'wikiSearch'; id: number; query: string } | { type: 'error'; message: string; stack?: string };
export const normalize = (text: string) => text.replace(/\r\n/g, '\n');

/** Offsets are UTF-16 code units in the normalized CodeMirror document. */
export function difference(before: string, after: string) {
  let from = 0, to = before.length, nextTo = after.length;
  while (from < to && from < nextTo && before[from] === after[from]) from++;
  while (to > from && nextTo > from && before[to - 1] === after[nextTo - 1]) { to--; nextTo--; }
  return { from, to, insert: after.slice(from, nextTo) };
}
export function mapSelection(before: string, after: string, selection: { anchor: number; head: number }, live = false) {
  const change = difference(before, after);
  // Native history maps a removed marker to the far edge of the replacement.
  // In Live Preview that edge is folded. Keep the caret on the paired blank row.
  if (live && selection.anchor === selection.head && change.from > 0 &&
      before[change.from - 1] === '\n') {
    const removed = before.slice(change.from, change.to);
    const marker = /^((?:[-+*]|\d+[.)])[ \t]+)(?:\n[ \t]*)?$/;
    const restored = marker.exec(change.insert);
    if (restored && /^\n*$/.test(removed) && selection.head >= change.from - 1 && selection.head <= change.to) {
      const caret = change.from + restored[1].length;
      return { anchor: caret, head: caret };
    }
    if (marker.test(removed) && /^\n*$/.test(change.insert)) {
      let start = change.from, end = change.from + change.insert.length;
      while (start && after[start - 1] === '\n') start--;
      while (after[end] === '\n') end++;
      const caret = start + Math.max(2, 2 * Math.floor((change.from - start) / 2));
      if (caret + 2 <= end && selection.head >= change.from && selection.head <= change.to)
        return { anchor: caret, head: caret };
    }
  }
  const map = (position: number) => Math.max(0, Math.min(after.length,
    position < change.from ? position : position <= change.to ? change.from + change.insert.length : position + change.insert.length - (change.to - change.from)));
  return { anchor: map(selection.anchor), head: map(selection.head) };
}
export function positionAt(text: string, offset: number) {
  const prefix = text.slice(0, offset), lastBreak = prefix.lastIndexOf('\n');
  return { line: prefix.split('\n').length - 1, character: offset - lastBreak - 1 };
}
export function validateEdit(value: unknown): value is Edit {
  if (!value || typeof value !== 'object') return false;
  const m = value as Partial<Edit>;
  return m.type === 'edit' && typeof m.id === 'string' && m.id.length <= 100 &&
    Number.isSafeInteger(m.baseVersion) && Number.isSafeInteger(m.from) && Number.isSafeInteger(m.to) &&
    m.from! >= 0 && m.to! >= m.from! && typeof m.insert === 'string' && !m.insert.includes('\r');
}
export interface Draft { base: string; text: string }

/** One submission in flight; subsequent local edits stay visible until acknowledged. */
export class DocumentSync {
  base: Snapshot | undefined;
  text = '';
  conflict = false;
  pending: { id: string; target: string } | undefined;
  private serial = 0;
  private held = false;
  private waiters: (() => void)[] = [];
  constructor(private send: (message: Edit) => void, private changed: (replace: boolean) => void, private restored?: Draft) {}
  edit(text: string) { this.text = text; this.changed(false); this.flush(); }
  /** Keep native preedit local so VS Code history receives only its final text. */
  hold() { this.held = true; }
  resume() { this.held = false; this.flush(); }
  receive(next: Snapshot) {
    next = { ...next, text: normalize(next.text) };
    if (this.base && next.version < this.base.version) return;
    if (!this.base) {
      this.base = next;
      this.text = this.restored?.text ?? next.text;
      this.conflict = !!this.restored && this.restored.base !== next.text && this.restored.text !== next.text;
      this.restored = undefined;
      this.changed(true); this.flush(); return;
    }
    if (next.ack && next.ack === this.pending?.id && next.text === this.pending.target) {
      this.base = next; this.pending = undefined;
      this.changed(false); this.flush(); return;
    }
    if (next.version === this.base.version && !next.rejected && !next.error) return;
    const clean = !this.pending && this.text === this.base.text && !this.conflict;
    this.base = next;
    this.pending = undefined;
    if (clean) { this.text = next.text; this.changed(true); }
    else { this.conflict = true; this.changed(false); }
    this.resolveWaiters();
  }
  reload() { if (!this.base) return; this.pending = undefined; this.conflict = false; this.text = this.base.text; this.changed(true); this.resolveWaiters(); }
  get dirty() { return !!this.base && this.text !== this.base.text; }
  draft(): Draft | undefined { return this.dirty ? { base: this.base!.text, text: this.text } : undefined; }
  async settled() { if (this.pending || (this.dirty && !this.conflict)) await new Promise<void>(resolve => this.waiters.push(resolve)); return !this.conflict; }
  private resolveWaiters() { if (!this.pending && (!this.dirty || this.conflict)) this.waiters.splice(0).forEach(resolve => resolve()); }
  private flush() {
    if (!this.base || this.pending || this.conflict || this.held || !this.dirty) { this.resolveWaiters(); return; }
    const id = String(++this.serial);
    this.pending = { id, target: this.text };
    this.send({ type: 'edit', id, baseVersion: this.base.version, ...difference(this.base.text, this.text) });
  }
}
