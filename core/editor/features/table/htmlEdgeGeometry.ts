import type { CellRect } from "./cellGeometry";
import type { HtmlTableGrid } from "./htmlGrid";

export interface HtmlTableEdgeTrack {
  readonly first: number;
  readonly last: number;
  readonly start: number;
  readonly end: number;
}
export interface HtmlTableEdgeTracks {
  readonly rows: readonly HtmlTableEdgeTrack[] | null;
  readonly columns: readonly HtmlTableEdgeTrack[] | null;
}

export function htmlTableEdgeTracks(
  grid: HtmlTableGrid,
  rows: readonly CellRect[],
  cells: readonly CellRect[],
): HtmlTableEdgeTracks {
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

function validInterval(start: number, end: number): boolean {
  return Number.isFinite(start) && Number.isFinite(end) && end > start;
}

function observableTracks(
  candidates: readonly (readonly number[])[],
): readonly HtmlTableEdgeTrack[] | null {
  if (
    candidates.length < 2 ||
    !candidates[0].length ||
    !candidates.at(-1)!.length
  )
    return null;
  const tracks: HtmlTableEdgeTrack[] = [];
  let previousIndex = 0,
    previousCoordinate = 0;
  for (let index = 0; index < candidates.length; index++) {
    const values = candidates[index];
    if (!values.length) continue;
    const min = Math.min(...values),
      max = Math.max(...values);
    if (max - min > 1) return null;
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

function contains(rect: CellRect, x: number, y: number): boolean {
  return (
    validInterval(rect.left, rect.right) &&
    validInterval(rect.top, rect.bottom) &&
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    x >= rect.left &&
    x <= rect.right &&
    y >= rect.top &&
    y <= rect.bottom
  );
}

function inTableBand(
  table: CellRect,
  clip: CellRect,
  x: number,
  y: number,
  em: number,
): boolean {
  return (
    Number.isFinite(em) &&
    em > 0 &&
    validInterval(table.left, table.right) &&
    validInterval(table.top, table.bottom) &&
    contains(clip, x, y) &&
    x >= table.left - em * 0.35 &&
    x <= table.right &&
    y >= table.top - em * 0.35 &&
    y <= table.bottom
  );
}

function trackAt(
  tracks: readonly HtmlTableEdgeTrack[],
  coordinate: number,
  outerStart: number,
): HtmlTableEdgeTrack | undefined {
  if (coordinate <= outerStart) return tracks[0];
  return tracks.find(
    (track) => coordinate >= track.start && coordinate <= track.end,
  );
}
export function htmlTableEdgeHit(
  table: CellRect,
  clip: CellRect,
  tracks: HtmlTableEdgeTracks,
  x: number,
  y: number,
  em: number,
): { axis: "row" | "column"; first: number; last: number } | null {
  if (!inTableBand(table, clip, x, y, em)) return null;
  const row =
    x <= table.left + 0.5 &&
    table.left >= clip.left &&
    table.left <= clip.right;
  const column =
    y <= table.top + 0.5 && table.top >= clip.top && table.top <= clip.bottom;
  if (!row && !column) return null;
  const axis = row ? "row" : "column";
  const axisTracks = row ? tracks.rows : tracks.columns;
  if (!axisTracks) return null;
  const track = trackAt(axisTracks, row ? y : x, row ? table.top : table.left);
  return track ? { axis, first: track.first, last: track.last } : null;
}
export function htmlTableEdgeDestination(
  table: CellRect,
  clip: CellRect,
  tracks: readonly HtmlTableEdgeTrack[],
  axis: "row" | "column",
  first: number,
  last: number,
  x: number,
  y: number,
  em: number,
): { destination: number; coordinate: number } | null {
  if (
    (axis !== "row" && axis !== "column") ||
    !Number.isInteger(first) ||
    !Number.isInteger(last) ||
    first < 0 ||
    last < first ||
    (tracks.length > 0 && last > tracks.at(-1)!.last)
  )
    throw new RangeError("Invalid HTML edge source range");
  if (!tracks.length || !inTableBand(table, clip, x, y, em)) return null;
  if (
    !tracks.some((track) => track.first === first) ||
    !tracks.some((track) => track.last === last)
  )
    return null;
  for (let index = 0; index < tracks.length; index++) {
    const track = tracks[index];
    if (!validInterval(track.start, track.end)) return null;
    if (
      index > 0 &&
      (tracks[index - 1].end !== track.start ||
        tracks[index - 1].last + 1 !== track.first)
    )
      return null;
  }
  const point = axis === "row" ? y : x;
  const track = trackAt(tracks, point, axis === "row" ? table.top : table.left);
  if (!track) return null;
  // Resolve the whole track as the drop zone. This matches the Obsidian
  // track-drag behavior and avoids requiring pixel-perfect alignment with a
  // midpoint or a separate insertion slot.
  const gap = track.last < first ? track.first : track.first > last ? track.last + 1 : first;
  const coordinate = track.last < first ? track.start : track.first > last ? track.end : point;
  const clipStart = axis === "row" ? clip.top : clip.left;
  const clipEnd = axis === "row" ? clip.bottom : clip.right;
  if (coordinate < clipStart || coordinate > clipEnd) return null;
  const destination = gap <= first ? gap : gap - (last - first + 1);
  if ((gap >= first && gap <= last + 1) || destination === first) return null;
  return { destination, coordinate };
}
