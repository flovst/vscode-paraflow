function outlineIcon(path: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><style>svg{color:#666}@media(prefers-color-scheme:dark){svg{color:#bbb}}@media(forced-colors:active){svg{color:CanvasText}}</style><path d="${path}" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  return "data:image/svg+xml," + encodeURIComponent(svg);
}

export const contextMenuIcons = {
  copy: outlineIcon("M3 10H2V2h8v1m-5 2h9v9H5z"),
  code: outlineIcon("M5 5 2 8l3 3m6-6 3 3-3 3M9.5 3l-3 10"),
  rows: outlineIcon("M2 2h12v12H2zm0 4h12M2 10h12"),
  columns: outlineIcon("M2 2h12v12H2zm4 0v12m4-12v12"),
  columnLeft: outlineIcon("M7 2h7v12H7zm3.5 0v12M1 8h4M3 6v4"),
  columnRight: outlineIcon("M2 2h7v12H2zm3.5 0v12M11 8h4m-2-2v4"),
  rowAbove: outlineIcon("M2 7h12v7H2zm0 3.5h12M8 1v4M6 3h4"),
  rowBelow: outlineIcon("M2 2h12v7H2zm0 3.5h12m-6 5.5v4m-2-2h4"),
  unmerge: outlineIcon(
    "M2 3h12v10H2zM8 3v2m0 6v2M7 8H4l1.5-1.5M9 8h3l-1.5-1.5",
  ),
  remove: outlineIcon("M2 4h12M6 2h4M4 4l1 10h6l1-10M7 7v4m2-4v4"),
  up: outlineIcon("M3 9l5-5 5 5M8 4v10"),
  down: outlineIcon("M3 7l5 5 5-5M8 12V2"),
  left: outlineIcon("M7 3 2 8l5 5M2 8h12"),
  right: outlineIcon("M9 3l5 5-5 5M14 8H2"),
  resize: outlineIcon("M3 7V3h4M3 3l10 10M9 13h4V9"),
  alignment: outlineIcon("M2 3h12M2 7h8M2 11h10"),
  options: outlineIcon("M3 8h.5m4.5 0h.5m4.5 0h.5"),
  merge: outlineIcon("M2 3h12v10H2zM3 8h3L5 6m1 2-1 2m8-2h-3l1-2m-1 2 1 2"),
};

export type ContextMenuItem = {
  readonly label: string;
  readonly icon?: string;
  readonly id?: string;
} & (
  | {
      readonly disabled?: boolean;
      readonly checked?: boolean;
      readonly radioGroup?: string;
      readonly shortcut?: string;
      readonly run: () => void;
    }
  | {
      readonly groups: readonly ContextMenuGroup[];
    }
);

export type ContextMenuGroup = readonly ContextMenuItem[];

export type ContextMenuLocation =
  | { readonly screenX: number; readonly screenY: number }
  | { readonly anchor: HTMLElement | SVGElement; readonly compact?: boolean }
  | { readonly x: number; readonly y: number };

export interface ContextMenuRequest {
  readonly groups: readonly ContextMenuGroup[];
  readonly location: ContextMenuLocation;
  readonly restoreFocus: () => void;
  readonly includeWorkspaceActions?: boolean;
}

export const editorContextMenuEvent = "paraflow-editor-context-menu";

export function requestEditorContextMenu(
  origin: Element,
  request: ContextMenuRequest,
): boolean {
  const window = origin.ownerDocument!.defaultView!;
  return !origin.dispatchEvent(
    new window.CustomEvent(editorContextMenuEvent, {
      bubbles: true,
      cancelable: true,
      detail: request,
    }),
  );
}

export function contextMenuKey(event: KeyboardEvent): boolean {
  return (
    !event.defaultPrevented &&
    !event.isComposing &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey))
  );
}
