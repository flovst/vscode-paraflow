import type { TableCellAddress } from "./state";

export interface TableTrackMove {
  readonly axis: "row" | "column";
  readonly direction: -1 | 1;
}

export function tableTrackShortcut(
  event: KeyboardEvent,
): TableTrackMove | null {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    !event.altKey ||
    event.shiftKey ||
    event.ctrlKey ||
    event.metaKey
  )
    return null;
  switch (event.key) {
    case "ArrowUp":
      return { axis: "row", direction: -1 };
    case "ArrowDown":
      return { axis: "row", direction: 1 };
    case "ArrowLeft":
      return { axis: "column", direction: -1 };
    case "ArrowRight":
      return { axis: "column", direction: 1 };
    default:
      return null;
  }
}

export function moveTableAddress<T extends TableCellAddress>(
  address: T,
  { axis, direction }: TableTrackMove,
): T {
  return { ...address, [axis]: address[axis] + direction };
}
