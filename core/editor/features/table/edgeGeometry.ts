import type { CellRect } from "./cellGeometry";

export interface TableEdgeTrack {
  readonly first: number;
  readonly last: number;
  readonly start: number;
  readonly end: number;
}
export interface TableEdgeTracks {
  readonly rows: readonly TableEdgeTrack[] | null;
  readonly columns: readonly TableEdgeTrack[] | null;
}

export function validInterval(start: number, end: number): boolean {
  return Number.isFinite(start) && Number.isFinite(end) && end > start;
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

// Two DOMRects can describe the same painted border with different subpixel coordinates.
export const tableBorderTolerance = 1;

function trackAt(
  tracks: readonly TableEdgeTrack[],
  coordinate: number,
  outerStart: number,
): TableEdgeTrack | undefined {
  if (coordinate <= outerStart) return tracks[0];
  const track = tracks.find((candidate) => coordinate <= candidate.end);
  return track && coordinate >= track.start - tableBorderTolerance ? track : undefined;
}
export function tableEdgeHit(
  table: CellRect,
  clip: CellRect,
  tracks: TableEdgeTracks,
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
export function tableEdgeDestination(
  table: CellRect,
  clip: CellRect,
  tracks: readonly TableEdgeTrack[],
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
    throw new RangeError("Invalid table edge source range");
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
      (Math.abs(tracks[index - 1].end - track.start) > tableBorderTolerance ||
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
