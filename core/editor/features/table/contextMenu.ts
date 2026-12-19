import type { EditorView } from "@codemirror/view";
import {
  contextMenuKey,
  requestEditorContextMenu,
  type ContextMenuGroup,
  type ContextMenuItem,
  type ContextMenuLocation,
} from "../../interaction/contextMenu";

interface TableMenuTarget {
  readonly row: number;
  readonly column: number;
}

interface TableContextMenuOptions {
  readonly more: HTMLElement;
  readonly address: (target: Element) => TableMenuTarget | null;
  readonly selected: () => {
    readonly top: number;
    readonly left: number;
    readonly bottom: number;
    readonly right: number;
  } | null;
  readonly focusCell: (target: TableMenuTarget) => boolean;
  readonly currentCell: () => Element | null;
  readonly captureFocus?: () => (() => void) | undefined;
  readonly groups: () => readonly ContextMenuGroup[];
  readonly show: (point: { x: number; y: number }) => void;
  readonly composing: () => boolean;
  readonly onError: (error: unknown) => void;
}

export function attachTableContextMenu(
  view: EditorView,
  owner: HTMLElement,
  options: TableContextMenuOptions,
): () => void {
  function active() {
    return !view.composing && !options.composing();
  }

  function context(event: MouseEvent) {
    if (!active()) return;
    try {
      const cell = options.address(event.target as Element);
      if (!cell) return;
      event.preventDefault();
      event.stopPropagation();
      const selected = options.selected();
      const inside =
        selected &&
        cell.row >= selected.top &&
        cell.row <= selected.bottom &&
        cell.column >= selected.left &&
        cell.column <= selected.right;
      if (inside || options.focusCell(cell)) {
        const location = { x: event.clientX, y: event.clientY };
        const point = event.isTrusted
          ? { screenX: event.screenX, screenY: event.screenY }
          : location;
        if (!show(point)) options.show(location);
      }
    } catch (error) {
      options.onError(error);
    }
  }

  function keyboard(event: KeyboardEvent) {
    if (
      !contextMenuKey(event) ||
      !active() ||
      (event.target !== owner &&
        !options.more.contains(event.target as Node) &&
        !options.address(event.target as Element))
    )
      return;
    try {
      const cell = options.currentCell();
      if (!cell) return;
      event.preventDefault();
      event.stopPropagation();
      const box = cell.getBoundingClientRect();
      const point = { x: box.left, y: box.bottom };
      if (!show(point)) options.show(point);
    } catch (error) {
      options.onError(error);
    }
  }

  function captureFocus() {
    const frame = owner.ownerDocument!;
    const activeElement = frame.activeElement as HTMLElement | null;
    // A native picker takes focus outside the webview. The toolbar button may
    // already be active; return to the retained cell editor instead of it,
    // unless a multi-cell grid selection owns focus on the table wrapper.
    const restoreSelection = options.captureFocus?.();
    const gridOwned = Boolean(options.captureFocus && !restoreSelection);
    const cellEditor = gridOwned
      ? null
      : options.currentCell()?.querySelector<HTMLElement>(
          '[contenteditable="true"]',
        );
    return () => {
      const target = cellEditor?.isConnected
        ? cellEditor
        : activeElement?.isConnected &&
            owner.contains(activeElement) &&
            !options.more.contains(activeElement)
          ? activeElement
          : owner;
      if (target.isConnected && owner.contains(target)) {
        if (target === owner && !owner.hasAttribute("tabindex"))
          owner.tabIndex = -1;
        target.focus({ preventScroll: true });
      }
      if (gridOwned) frame.getSelection()?.removeAllRanges();
      restoreSelection?.();
    };
  }

  function show(location: ContextMenuLocation, restoreFocus = captureFocus()) {
    return requestEditorContextMenu(owner, {
      groups: options.groups(),
      location,
      restoreFocus,
    });
  }

  let toolbarFocus: (() => void) | undefined;
  const captureToolbarFocus = () => { toolbarFocus = captureFocus(); };
  function toolbar(event: Event) {
    if (!active()) return;
    try {
      const box = options.more.getBoundingClientRect();
      const restoreFocus = toolbarFocus;
      toolbarFocus = undefined;
      if (show({ x: box.left, y: box.bottom }, restoreFocus)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    } catch (error) {
      options.onError(error);
    }
  }

  function rightPointer(event: PointerEvent | MouseEvent) {
    if (
      event.button === 2 &&
      active() &&
      options.address(event.target as Element)
    )
      event.preventDefault();
  }

  owner.addEventListener("contextmenu", context, true);
  owner.addEventListener("keydown", keyboard, true);
  owner.addEventListener("pointerdown", rightPointer, true);
  owner.addEventListener("mousedown", rightPointer, true);
  options.more.addEventListener("click", toolbar, true);
  options.more.addEventListener("mousedown", captureToolbarFocus, true);
  return () => {
    owner.removeEventListener("contextmenu", context, true);
    owner.removeEventListener("keydown", keyboard, true);
    owner.removeEventListener("pointerdown", rightPointer, true);
    owner.removeEventListener("mousedown", rightPointer, true);
    options.more.removeEventListener("click", toolbar, true);
    options.more.removeEventListener("mousedown", captureToolbarFocus, true);
  };
}

export function tableMenuButton(
  button: HTMLButtonElement,
  run = () => button.click(),
  icon?: string,
): ContextMenuItem {
  const checked =
    button.getAttribute("aria-checked") ?? button.getAttribute("aria-pressed");
  return {
    label: button.getAttribute("aria-label") ?? button.textContent ?? "",
    icon,
    disabled: button.disabled,
    ...(checked !== null ? { checked: checked === "true" } : {}),
    run,
  };
}

export function tableMenuNavigation(event: KeyboardEvent, menu: HTMLElement) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    (event.target as Element).matches("input, select, textarea") ||
    !menu.contains(event.target as Node) ||
    !["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)
  )
    return;
  const buttons = [
    ...menu.querySelectorAll<HTMLButtonElement>(
      "button:not(:disabled):not([hidden] button)",
    ),
  ];
  if (!buttons.length) return;
  event.preventDefault();
  event.stopPropagation();
  const current = buttons.indexOf(
    menu.ownerDocument!.activeElement as HTMLButtonElement,
  );
  const index =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? buttons.length - 1
        : (current + (event.key === "ArrowUp" ? -1 : 1) + buttons.length) %
          buttons.length;
  buttons[index].focus({ preventScroll: true });
  const item = buttons[index].getBoundingClientRect();
  const top = menu.getBoundingClientRect().top + menu.clientTop;
  const bottom = top + menu.clientHeight;
  if (item.top < top) menu.scrollTop += item.top - top;
  else if (item.bottom > bottom) menu.scrollTop += item.bottom - bottom;
}
