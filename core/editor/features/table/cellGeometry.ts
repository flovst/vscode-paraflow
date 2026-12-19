export interface CellRect {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}
export function tableCellNextLinePoint(
  rects: readonly CellRect[],
  bounds: CellRect,
  caret: CellRect,
  x: number,
  direction: -1 | 1,
): { x: number; y: number } | null {
  const center = (caret.top + caret.bottom) / 2;
  const next = rects.filter(
    (rect) =>
      rect.bottom > rect.top &&
      (direction > 0 ? rect.top > center : rect.bottom < center),
  );
  return next.length ? tableCellEdgePoint(next, bounds, x, direction) : null;
}
export function tableCellEdgePoint(
  rects: readonly CellRect[],
  bounds: CellRect,
  x: number,
  direction: -1 | 1,
): { x: number; y: number } {
  const lines = rects.filter((rect) => rect.bottom > rect.top);
  const line =
    lines.reduce<CellRect | null>(
      (best, rect) =>
        !best ||
        (direction > 0 ? rect.top < best.top : rect.bottom > best.bottom)
          ? rect
          : best,
      null,
    ) ?? bounds;
  return {
    x: Math.max(bounds.left + 0.5, Math.min(bounds.right - 0.5, x)),
    y: (line.top + line.bottom) / 2,
  };
}
