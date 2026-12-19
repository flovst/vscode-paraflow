import type { ContextMenuRequest, ContextMenuGroup } from '../../core/editor/interaction/contextMenu';
import type { MenuRequest } from '../shared/sync';

export function nativeMenu(root: HTMLElement, text: () => string,
  send: (request: MenuRequest) => void, report: (error: unknown) => void) {
  let serial = 0;
  let pending: { id: string; text: string; request: ContextMenuRequest; actions: Map<string, () => void> } | undefined;
  const listener = (event: Event) => {
    const request = (event as CustomEvent<ContextMenuRequest>).detail;
    if (!request?.groups) return;
    event.preventDefault();
    const actions = new Map<string, () => void>(), items: MenuRequest['items'] = [];
    function flatten(groups: readonly ContextMenuGroup[], prefix = '') {
      for (const group of groups) for (const item of group) {
        if ('groups' in item) flatten(item.groups, prefix + item.label + ' › ');
        else if (!item.disabled) {
          const id = String(items.length);
          actions.set(id, item.run);
          items.push({ id, label: prefix + item.label, description: [item.checked ? '✓' : '', item.shortcut ?? ''].filter(Boolean).join(' ') });
        }
      }
    }
    flatten(request.groups);
    const id = String(++serial);
    pending = { id, text: text(), request, actions };
    send({ type: 'menu', id, items });
  };
  root.addEventListener('paraflow-editor-context-menu', listener);
  return {
    respond(id: string, choice?: string) {
      if (pending?.id !== id) return;
      const current = pending; pending = undefined;
      // Actions close over source targets; reject stale documents and hidden tabs.
      if (!root.isConnected || root.ownerDocument.hidden || current.text !== text()) return;
      try {
        current.request.restoreFocus();
        if (choice !== undefined) current.actions.get(choice)?.();
      } catch (error) { report(error); }
    },
    dispose() { pending = undefined; root.removeEventListener('paraflow-editor-context-menu', listener); },
  };
}
