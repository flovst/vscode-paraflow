import type { CellRect } from "./cellGeometry";
import type { HtmlTableGrid } from "./htmlGrid";

import { tableBorderTolerance, validInterval, type TableEdgeTrack, type TableEdgeTracks } from "./edgeGeometry";

export function htmlTableEdgeTracks(
  grid: HtmlTableGrid,
  rows: readonly CellRect[],
  cells: readonly CellRect[],
): TableEdgeTracks {
  if (rows.length !== grid.rows || cells.length !== grid.anchors.length)
    throw new RangeError("HTML edge rects must match grid order and count");
  const rowBoundaries: number[][] = Array.from(
    { length: grid.rows + 1 },
    () => [],
  );
  const columnBoundaries: number[][] = Array.from(
    { length: grid.columns + 1 },
    () => [],
  );
  let validRows = true,
    validColumns = true;
  rows.forEach((rect, index) => {
    if (!validInterval(rect.top, rect.bottom)) validRows = false;
    rowBoundaries[index].push(rect.top);
    rowBoundaries[index + 1].push(rect.bottom);
  });
  cells.forEach((rect, index) => {
    if (!validInterval(rect.left, rect.right)) validColumns = false;
    const anchor = grid.anchors[index];
    columnBoundaries[anchor.column].push(rect.left);
    columnBoundaries[anchor.column + anchor.cell.columnSpan].push(rect.right);
  });
  return {
    rows: validRows ? observableTracks(rowBoundaries) : null,
    columns: validColumns ? observableTracks(columnBoundaries) : null,
  };
}

function observableTracks(
  candidates: readonly (readonly number[])[],
): readonly TableEdgeTrack[] | null {
  if (
    candidates.length < 2 ||
    !candidates[0].length ||
    !candidates.at(-1)!.length
  )
    return null;
  const tracks: TableEdgeTrack[] = [];
  let previousIndex = 0,
    previousCoordinate = 0;
  for (let index = 0; index < candidates.length; index++) {
    const values = candidates[index];
    if (!values.length) continue;
    const min = Math.min(...values),
      max = Math.max(...values);
    if (max - min > tableBorderTolerance) return null;
    // Use the extent midpoint so repeated origins cannot weight the boundary.
    const coordinate = min + (max - min) / 2;
    if (index > 0) {
      if (!validInterval(previousCoordinate, coordinate)) return null;
      tracks.push({
        first: previousIndex,
        last: index - 1,
        start: previousCoordinate,
        end: coordinate,
      });
    }
    previousIndex = index;
    previousCoordinate = coordinate;
  }
  return tracks;
}
