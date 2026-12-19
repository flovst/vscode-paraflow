/** Preserve the inner focus target across the host iframe's activation cycle. */
export function retainWebviewFocus(root: HTMLElement): () => void {
  const document = root.ownerDocument;
  const window = document.defaultView!;
  let target: HTMLElement | null = null;
  let disposed = false;
  const remember = (event: FocusEvent) => {
    const element = event.target;
    target = element instanceof window.HTMLElement && root.contains(element) ? element : null;
  };
  const restore = () => {
    // The host may briefly focus the iframe itself, clearing its inner target.
    // Let the pointer/default focus action finish before checking the vacancy.
    queueMicrotask(() => {
      if (disposed || !document.hasFocus() || !target?.isConnected || !root.contains(target)) return;
      const active = document.activeElement;
      if (active !== document.body && active !== document.documentElement) return;
      target.focus({ preventScroll: true });
    });
  };
  document.addEventListener('focusin', remember);
  window.addEventListener('focus', restore);
  return () => {
    disposed = true;
    document.removeEventListener('focusin', remember);
    window.removeEventListener('focus', restore);
  };
}
