import type { ContextCommand } from '../shared/context';
import type { ParaFlowMode } from '../shared/modes';
import type { EditorBinding } from './core-types';
import type { EditorShortcutCommand } from '../../core/editor/shortcuts';

function insertLink(binding: EditorBinding, kind: 'insert-link' | 'insert-image' | 'insert-wiki-link') {
  if (!binding.canEditInlineMarkdown?.()) return;
  const { from, to, text } = binding.selection!();
  if (/[\n\r]/.test(text)) return;
  const wiki = kind === 'insert-wiki-link';
  if (wiki && /[[\]|]/.test(text)) return;
  const start = kind === 'insert-image' ? '![' : '[';
  const label = text.replace(/[[\]\\]/g, '\\$&');
  const insert = wiki ? '[[' + (text ? '|' + text : '') + ']]' : start + label + ']()';
  const cursor = from + (wiki ? 2 : text ? insert.length - 1 : start.length);
  if (binding.applyEdit({ from, to, insert }, binding.revision()))
    binding.restoreEditingSelection({ anchor: cursor, head: cursor });
}

export function editorContextMenu(
  root: HTMLElement, getBinding: () => EditorBinding | undefined, getMode: () => ParaFlowMode,
  editable: () => boolean, open: (href: string) => void, report: (error: unknown) => void,
) {
  const doc = root.ownerDocument;
  let pending: { id: string; restore(): void; apply(command: ContextCommand): Promise<void> } | undefined;
  let keyboard = false;
  const cancel = () => { pending = undefined; keyboard = false; };
  const key = (e: KeyboardEvent) => {
    cancel();
    keyboard = e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10');
  };
  const capture = (event: MouseEvent) => {
    const binding = getBinding(), target = event.target as HTMLElement;
    pending = undefined;
    if (!binding || event.defaultPrevented || target.closest('input, textarea, .paraflow-document-search')) {
      root.dataset.vscodeContext = '{}';
      return;
    }
    const mode = getMode(), reading = mode === 'ReadingView';
    const point = keyboard || !(event.clientX || event.clientY) ? undefined : { x: event.clientX, y: event.clientY };
    keyboard = false;
    const context = binding.contextState?.(point, target);
    const anchor = target.closest<HTMLAnchorElement>('a[data-paraflow-link]');
    const link = context?.link ?? (anchor && { destination: anchor.dataset.paraflowLink!, open: () => anchor.click() });
    const path = target.closest<HTMLElement>('img[data-paraflow-path]')?.dataset.paraflowPath;
    const code = context?.code ?? target.closest('pre[data-md-code-block]')?.querySelector('code')?.textContent;
    const writable = !reading && editable() && !!context?.editable && !context.composing;
    const format = writable && !path && code == null && !target.closest('.paraflow-table-block, .paraflow-html-table');
    const selection = binding.viewState().selection;
    const selected = reading ? binding.selectionText?.() : undefined;
    const id = crypto.randomUUID(), revision = binding.revision();
    root.dataset.vscodeContext = JSON.stringify({
      webviewSection: 'editor', pfMenuId: id, pfEditable: writable, pfFormat: format,
      pfSelection: !!context?.selection, pfCopySelection: !!selected, pfCode: code != null,
      pfLink: !!link, pfImage: !!path, pfCallout: writable && !!context?.calloutType, pfFold: !!context?.callout,
      preventDefaultContextMenuItems: reading,
    });

    const current = () => {
      if (doc.hidden || !root.isConnected || !target.isConnected || binding !== getBinding() ||
          mode !== getMode() || binding.revision() !== revision) return false;
      const now = binding.viewState().selection;
      return selection.anchor === now.anchor && selection.head === now.head;
    };
    pending = {
      id,
      restore() { if (current()) void binding.focus().catch(report); },
      async apply({ action, argument }) {
        if (!current()) return;
        await binding.focus();
        if (!current()) return;
        switch (action) {
          case 'open-link': link?.open(); return;
          case 'open-image': if (path) open(path); return;
          case 'copy-link': if (link) await navigator.clipboard.writeText(link.destination); return;
          case 'copy-image': if (path) await navigator.clipboard.writeText(path); return;
          case 'copy-code': if (code != null) await navigator.clipboard.writeText(code); return;
          case 'copy-selection': if (selected) await navigator.clipboard.writeText(selected); return;
          case 'toggle-callout': context?.callout?.toggle(); return;
          case 'change-callout': if (writable && editable() && argument) context?.calloutType?.change(argument); return;
        }
        if (!format || !editable() || !context?.prepareEdit()) return;
        if (action === 'insert-link' || action === 'insert-wiki-link' || action === 'insert-image')
          insertLink(binding, action);
        else if (action === 'insert-table') binding.insertTable?.();
        else binding.runCommand?.(action);
      },
    };
  };
  async function runShortcut(action: ContextCommand['action'], argument?: string) {
    const binding = getBinding();
    if (!binding || getMode() === 'ReadingView' || !editable()) return;
    const context = binding.contextState?.(undefined, root);
    if (!context?.editable || context.composing || !context.prepareEdit()) return;
    await binding.focus();
    if (action === 'insert-link' || action === 'insert-wiki-link' || action === 'insert-image')
      insertLink(binding, action);
    else if (action === 'insert-table') binding.insertTable?.();
    else if (action === 'change-callout') context.calloutType?.change(argument ?? 'note');
    else binding.runCommand?.(action as EditorShortcutCommand);
  }
  root.addEventListener('contextmenu', capture);
  root.addEventListener('pointerdown', cancel, true);
  root.addEventListener('keydown', key, true);
  // VS Code changes this class for the lifetime of the native menu. A command
  // can arrive just after dismissal, so retain its token until the next input.
  let showing = false;
  const observer = new MutationObserver(() => {
    const visible = doc.body.classList.contains('vscode-context-menu-visible');
    if (showing && !visible) pending?.restore();
    showing = visible;
  });
  observer.observe(doc.body, { attributeFilter: ['class'] });
  return {
    invoke(message: ContextCommand) {
      if (pending?.id !== message.id) return;
      const entry = pending;
      pending = undefined;
      void entry.apply(message).catch(report);
    },
    runShortcut(action: ContextCommand['action'], argument?: string) {
      void runShortcut(action, argument).catch(report);
    },
    dispose() {
      observer.disconnect();
      cancel();
      root.removeEventListener('contextmenu', capture);
      root.removeEventListener('pointerdown', cancel, true);
      root.removeEventListener('keydown', key, true);
    },
  };
}
