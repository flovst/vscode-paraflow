interface TableCellPointerInput {
  readonly dom: HTMLElement;
  focusAtPoint(x: number, y: number): boolean;
}

export function bindTableCellPointer(
  table: HTMLTableElement,
  inputs: ReadonlyMap<Element, TableCellPointerInput>,
  onError: (error: unknown) => void,
): (x: number, y: number) => void {
  function focusAtPoint(x: number, y: number, target?: Element): boolean {
    const cell = target?.closest("td,th");
    let input = cell ? inputs.get(cell) : undefined;
    if (!input) {
      const bounds = table.getBoundingClientRect();
      // Collapsed borders can hit the table or row itself in Gecko.
      if (
        x < bounds.left ||
        x > bounds.right ||
        y < bounds.top ||
        y > bounds.bottom
      )
        return false;
      let nearest = Infinity;
      for (const [cell, candidate] of inputs) {
        const rect = cell.getBoundingClientRect();
        const dx = Math.max(rect.left - x, 0, x - rect.right);
        const dy = Math.max(rect.top - y, 0, y - rect.bottom);
        const distance = dx * dx + dy * dy;
        if (distance < nearest) {
          nearest = distance;
          input = candidate;
        }
      }
    }
    if (!input || (target && input.dom.contains(target))) return false;
    try {
      return input.focusAtPoint(x, y);
    } catch (error) {
      onError(error);
      return false;
    }
  }
  table.addEventListener("mousedown", (raw) => {
    const event = raw as MouseEvent;
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.shiftKey ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return;
    const target = event.target as Element;
    if (target.closest("button, input, textarea, select")) return;
    if (focusAtPoint(event.clientX, event.clientY, target))
      event.preventDefault();
  });
  return focusAtPoint;
}

export function tableCellPointerOffset(
  input: HTMLElement,
  x: number,
  y: number,
  length: number,
  positionAtPoint: (x: number, y: number) => number | null,
): number {
  const rect = input.getBoundingClientRect();
  const clamp = (point: number, start: number, end: number) => {
    const inset = Math.min(0.5, (end - start) / 2);
    return Math.max(start + inset, Math.min(end - inset, point));
  };
  return (
    positionAtPoint(
      clamp(x, rect.left, rect.right),
      clamp(y, rect.top, rect.bottom),
    ) ?? (x < (rect.left + rect.right) / 2 ? 0 : length)
  );
}
