import type { CellRect } from "./cellGeometry";

export function tableEdgeHit(
  table: CellRect,
  clip: CellRect,
  rows: readonly CellRect[],
  columns: readonly CellRect[],
  x: number,
  y: number,
  em: number,
): { axis: "row" | "column"; index: number } | null {
  if (table.right <= table.left || table.bottom <= table.top) return null;
  if (x < clip.left || x > clip.right || y < clip.top || y > clip.bottom)
    return null;
  const band = em * 0.35;
  const row =
    y >= table.top - band &&
    y <= table.bottom &&
    x >= table.left - band &&
    x <= table.left + 0.5 &&
    table.left >= clip.left &&
    table.left <= clip.right;
  const column =
    x >= table.left - band &&
    x <= table.right &&
    y >= table.top - band &&
    y <= table.top + 0.5 &&
    table.top >= clip.top &&
    table.top <= clip.bottom;
  if (!row && !column) return null;
  const tracks = row ? rows : columns;
  const coordinate = row ? y : x;
  const index = tracks.findIndex(
    (track) => coordinate <= (row ? track.bottom : track.right),
  );
  return {
    axis: row ? "row" : "column",
    index: index < 0 ? tracks.length - 1 : index,
  };
}

export function tableEdgeDestination(
  tracks: readonly CellRect[],
  axis: "row" | "column",
  first: number,
  last: number,
  x: number,
  y: number,
): number | null {
  const start = axis === "row" ? "top" : "left";
  const end = axis === "row" ? "bottom" : "right";
  const perpendicularStart = axis === "row" ? "left" : "top";
  const perpendicularEnd = axis === "row" ? "right" : "bottom";
  const coordinate = axis === "row" ? y : x;
  const perpendicular = axis === "row" ? x : y;
  if (
    coordinate < tracks[0][start] ||
    coordinate > tracks.at(-1)![end] ||
    perpendicular < tracks[0][perpendicularStart] ||
    perpendicular > tracks[0][perpendicularEnd]
  )
    return null;
  // Treat the whole target track as its insertion zone. Requiring the pointer
  // to cross a midpoint made the drop zone feel like a narrow slot, unlike
  // the Obsidian implementation which resolves to the track under the pointer.
  const target = tracks.findIndex((track) => coordinate <= track[end]);
  const index = target < 0 ? tracks.length - 1 : target;
  if (index < first) return index;
  if (index > last) return index + 1 - (last - first + 1);
  return first;
}
