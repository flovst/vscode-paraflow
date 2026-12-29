import { EditorView, ViewPlugin, type EditorViewConfig } from '@codemirror/view';
import { StateEffect } from '@codemirror/state';
import { openSearchPanel } from '@codemirror/search';

/** Typed boundary between the vendored view and the VS Code bridge. */
export function createHostView(config: EditorViewConfig, command: (command: 'save' | 'undo' | 'redo') => void, onSelection?: (selection: { anchor: number; head: number }) => void, nativeFind = false) {
  if (!config.state) throw new Error('Core did not supply an EditorState');
  const updates = EditorView.updateListener.of(update => {
    if (update.selectionSet || update.docChanged) {
      queueMicrotask(() => onSelection?.(update.view.state.selection.main));
    }
  });
  // Nested cell editors own their keyboard events. Route document find to the
  // root CM search before a child consumes it, while leaving native A/B intact.
  const nestedFind = ViewPlugin.define(view => {
    // The core's ParaFlow drag policy handles CM text; projected table cells
    // own separate contenteditable selections and need the same host default.
    const dragstart = (event: DragEvent) => {
      const target = event.target as Element;
      if (view.dom.ownerDocument.body.dataset.disableTextDrag === 'false') return;
      if (target.closest?.('[draggable="true"]')) return;
      const editable = target.closest?.('[contenteditable]');
      if (!editable || editable === view.contentDOM || editable.getAttribute('contenteditable') !== 'true') return;
      const selection = view.dom.ownerDocument.getSelection();
      if (!selection || selection.isCollapsed || !editable.contains(selection.anchorNode) || !editable.contains(selection.focusNode)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const keydown = (event: KeyboardEvent) => {
      // The core already has highest-precedence history maps, and nested cells
      // own their key events. Capture before either can run a second history.
      const target = event.target as Element;
      const editable = target.closest?.('[contenteditable="true"]');
      const inDocument = editable && view.contentDOM.contains(editable);
      if (inDocument && !event.isComposing && !event.altKey && (event.ctrlKey || event.metaKey)) {
        const key = event.key.toLowerCase();
        const action = key === 'z' ? (event.shiftKey ? 'redo' : 'undo') : !event.shiftKey && key === 'y' ? 'redo' : !event.shiftKey && key === 's' ? 'save' : undefined;
        if (action) {
          event.preventDefault(); event.stopImmediatePropagation(); command(action); return;
        }
      }
      if (nativeFind || event.isComposing || event.altKey || event.shiftKey ||
          !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'f') return;
      const active = view.dom.ownerDocument.activeElement;
      if (!view.contentDOM.contains(target) && !active?.closest('.paraflow-document-search, .paraflow-table-block, .paraflow-html-table, .paraflow-table-exit, .paraflow-document-tail')) return;
      if (openSearchPanel(view)) { event.preventDefault(); event.stopImmediatePropagation(); }
    };
    const beforeinput = (event: InputEvent) => {
      const editable = (event.target as Element).closest?.('[contenteditable="true"]');
      if (!editable || !view.contentDOM.contains(editable) || event.isComposing ||
          !['historyUndo', 'historyRedo'].includes(event.inputType)) return;
      event.preventDefault(); event.stopImmediatePropagation();
      command(event.inputType === 'historyUndo' ? 'undo' : 'redo');
    };
    const doc = view.dom.ownerDocument;
    const dragging = (event: PointerEvent) => {
      if ((event.buttons & 1) && view.dom.contains(event.target as Node)) view.dom.classList.add('paraflow-dragging');
    };
    const release = () => view.dom.classList.remove('paraflow-dragging');
    view.dom.addEventListener('pointermove', dragging);
    doc.addEventListener('pointerup', release, true);
    doc.addEventListener('pointercancel', release, true);
    doc.defaultView?.addEventListener('blur', release);
    view.dom.addEventListener('keydown', keydown, true);
    view.dom.addEventListener('beforeinput', beforeinput, true);
    view.dom.addEventListener('dragstart', dragstart, true);
    return { destroy() {
      view.dom.removeEventListener('pointermove', dragging);
      doc.removeEventListener('pointerup', release, true);
      doc.removeEventListener('pointercancel', release, true);
      doc.defaultView?.removeEventListener('blur', release);
      view.dom.removeEventListener('keydown', keydown, true); view.dom.removeEventListener('beforeinput', beforeinput, true); view.dom.removeEventListener('dragstart', dragstart, true); } };
  });
  const state = config.state.update({ effects: StateEffect.appendConfig.of([updates, nestedFind]) }).state;
  return new EditorView({ ...config, state });
}
