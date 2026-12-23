import type { StatusMenu, StatusMenuAction } from '../shared/status-menu';

/** A transient popup inside the editor surface. */
export function statusMenu(root: HTMLElement, send: (message: StatusMenuAction) => void,
  restore: () => void) {
  const doc = root.ownerDocument, win = doc.defaultView!;
  let popup: HTMLElement | undefined, current: StatusMenu | undefined;
  function close(focus = false, item?: string) {
    if (!current) return;
    const id = current.id; current = undefined; popup?.remove(); popup = undefined;
    send({ type: 'statusMenuAction', id, item });
    if (focus) restore();
  }
  function show(menu: StatusMenu) {
    close(); current = menu;
    popup = doc.createElement('div'); popup.className = 'paraflow-status-menu';
    popup.dataset.kind = menu.kind;
    popup.setAttribute('role', 'menu'); popup.setAttribute('aria-label', menu.title);
    const title = doc.createElement('div'); title.className = 'paraflow-status-menu-title';
    title.textContent = menu.title; popup.append(title);
    for (const item of menu.items) {
      const button = doc.createElement('button'); button.type = 'button';
      button.setAttribute('role', 'menuitemradio'); button.setAttribute('aria-checked', String(item.checked));
      button.dataset.item = item.id;
      const check = doc.createElement('span'); check.className = 'paraflow-status-menu-check'; check.textContent = item.checked ? '✓' : '';
      const label = doc.createElement('span'); label.textContent = item.label;
      const detail = doc.createElement('span'); detail.className = 'paraflow-status-menu-detail'; detail.textContent = item.detail ?? '';
      button.append(check, label, detail); button.addEventListener('click', () => close(true, item.id)); popup.append(button);
    }
    popup.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey ||
          event.altKey || (event.shiftKey && event.key !== 'Tab')) return;
      const buttons = [...popup!.querySelectorAll<HTMLButtonElement>('button')];
      const index = buttons.indexOf(doc.activeElement as HTMLButtonElement);
      if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); event.stopPropagation(); close(true); }
      else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault(); event.stopPropagation(); buttons[index]?.click();
      }
      else if (['ArrowDown','ArrowUp','Home','End'].includes(event.key)) {
        event.preventDefault(); event.stopPropagation();
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
          (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next]?.focus();
      }
    });
    root.append(popup);
    (popup.querySelector<HTMLButtonElement>('[aria-checked="true"]') ?? popup.querySelector('button'))?.focus();
  }
  const outside = (event: Event) => { if (popup && !popup.contains(event.target as Node)) close(); };
  const blur = () => close();
  doc.addEventListener('pointerdown', outside, true);
  win.addEventListener('blur', blur);
  doc.addEventListener('visibilitychange', blur);
  return { show, close, destroy() { close(); doc.removeEventListener('pointerdown', outside, true); win.removeEventListener('blur', blur); doc.removeEventListener('visibilitychange', blur); } };
}
