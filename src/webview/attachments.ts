import { ViewPlugin } from '@codemirror/view';
import type { AttachmentRequest, AttachmentResult } from '../shared/attachments';

type Sender = (message: AttachmentRequest | { type: 'attachmentWarning'; message: string }) => void;

// A replaced image keeps its Markdown path. Reuse its revision when a view is remounted.
const revisions = new Map<string, string>();
export function attachmentUrl(source: string) {
  const url = new URL(source, document.body.dataset.resourceBase);
  const revision = revisions.get(url.origin + url.pathname);
  if (revision) url.searchParams.set('pf-rev', revision);
  return url.href;
}

export function createFileTransfers() {
  let send: Sender | undefined;
  let serial = 0, queue = Promise.resolve();
  let waiting: { id: number; finish: (result: AttachmentResult) => void } | undefined;

  const pickers = new Map<HTMLElement, () => void>();
  const extension = ViewPlugin.define(view => {
    const targets = new Set<{ from: number; to: number; valid: boolean }>();
    const warn = (message: string) => send?.({ type: 'attachmentWarning', message });
    const upload = (files: File[] | undefined, paste: boolean, from: number, to: number) => {
      const target = { from, to, valid: true };
      targets.add(target);
      queue = queue.then(async () => {
        if (!send || !target.valid) return;
        const data = await Promise.all((files ?? []).map(async file => ({
          name: file.name, type: file.type, data: await file.arrayBuffer(),
        })));
        const id = ++serial;
        const result = await new Promise<AttachmentResult>(finish => {
          waiting = { id, finish };
          send!({ type: 'attach', id, files: data, paste, pick: !files });
        });
        if (result.errors.length) warn(result.errors.join('\n'));
        const insert = result.markdown;
        if (!insert) return;
        if (!target.valid || view.state.readOnly || view.composing || !view.dom.isConnected) {
          warn(document.documentElement.lang.startsWith('zh')
            ? '附件已保存，原插入位置已改变。' : 'Files saved. The original insertion point has changed.');
          return;
        }
        const selection = view.state.selection.main;
        const follow = !paste || (selection.from === target.from && selection.to === target.to);
        targets.delete(target);
        view.dispatch({
          changes: { from: target.from, to: target.to, insert },
          ...(follow ? { selection: { anchor: target.from + insert.length }, scrollIntoView: true } : {}),
          userEvent: paste ? 'input.paste' : 'input.drop',
        });
        if (!paste && !document.hidden) view.focus();
      }).catch(error => warn(String(error))).finally(() => { targets.delete(target); });
    };
    pickers.set(view.dom, () => {
      if (view.state.readOnly || view.composing) return;
      const { from, to } = view.state.selection.main;
      upload(undefined, true, from, to);
    });
    const files = (event: ClipboardEvent | DragEvent) => {
      if (!send) return;
      const paste = event.type === 'paste';
      const transfer = paste ? (event as ClipboardEvent).clipboardData : (event as DragEvent).dataTransfer;
      if (!transfer || !transfer.types.includes('Files')) return;
      const element = event.target as Element;
      if (element.closest('input, textarea, .paraflow-document-search') ||
          element.closest('.cm-editor') !== view.dom) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (view.state.readOnly || view.composing || view.dom.closest('[hidden]')) return;
      if (event.type === 'dragover') { transfer.dropEffect = 'copy'; return; }
      const input = Array.from(transfer.files);
      if (!input.length) return;
      if (paste) {
        const { from, to } = view.state.selection.main;
        upload(input, true, from, to);
      } else {
        const { clientX: x, clientY: y } = event as DragEvent;
        const at = view.posAtCoords({ x, y }, false);
        upload(input, false, at, at);
      }
    };
    view.dom.addEventListener('paste', files, true);
    view.dom.addEventListener('drop', files, true);
    view.dom.addEventListener('dragover', files, true);
    return {
      update(update) {
        if (!update.docChanged) return;
        for (const target of targets) {
          // File writes may overlap typing or another paste. Anchor to the
          // original range, never replace a selection edited in the meantime.
          if (target.from !== target.to && update.changes.touchesRange(target.from, target.to)) target.valid = false;
          target.from = update.changes.mapPos(target.from, 1);
          target.to = update.changes.mapPos(target.to, 1);
        }
      },
      destroy() {
        pickers.delete(view.dom);
        for (const target of targets) target.valid = false;
        view.dom.removeEventListener('paste', files, true);
        view.dom.removeEventListener('drop', files, true);
        view.dom.removeEventListener('dragover', files, true);
      },
    };
  });
  return {
    extension,
    connect(sender: Sender) { send = sender; },
    refresh(href: string) {
      const target = new URL(href, document.body.dataset.resourceBase);
      revisions.set(target.href, String(Date.now()));
      for (const image of document.querySelectorAll<HTMLImageElement>('img[src]')) {
        if (image.src.startsWith(target.href) && new URL(image.src).pathname === target.pathname)
          image.src = attachmentUrl(image.src);
      }
    },
    pick() {
      for (const [dom, pick] of pickers) if (dom.isConnected && dom.getClientRects().length) { pick(); return; }
    },
    complete(result: AttachmentResult) {
      if (waiting?.id !== result.id) return;
      waiting.finish(result);
      waiting = undefined;
    },
    settled() { return queue; },
  };
}
