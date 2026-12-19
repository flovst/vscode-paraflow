export type ParagraphRunKind = "middle" | "leading" | "trailing" | "document";

export interface ParagraphRun {
  kind: ParagraphRunKind;
  from: number;
  to: number;
  editableAnchors: readonly number[];
  gaps: readonly { from: number; to: number }[];
  rows: readonly {
    position: number;
    kind: "gap-head" | "editable" | "folded";
  }[];
}

// Coordinates belong to the normalized LF source. Syntax admission is the
// caller's responsibility; temporary anchors never restart the static rhythm.
export function partitionParagraphRun(input: {
  kind: ParagraphRunKind;
  from: number;
  to: number;
  explicitAnchors: readonly number[];
}): ParagraphRun | null {
  const { kind, from, to, explicitAnchors } = input;
  const count = to - from;
  if (kind === "middle" && count < 2) return null;
  const anchors = new Set<number>();
  for (let offset = 2; offset <= 2 * (Math.floor(count / 2) - 1); offset += 2)
    anchors.add(from + offset);
  if (kind === "document" || (kind === "leading" && count >= 2))
    anchors.add(from);
  if (kind === "document" || kind === "trailing") anchors.add(to);
  for (const anchor of explicitAnchors)
    if (from <= anchor && anchor <= to) anchors.add(anchor);
  const editableAnchors = [...anchors].sort((a, b) => a - b);
  const points = [...new Set([from, ...editableAnchors, to])].sort(
    (a, b) => a - b,
  );
  const gaps =
    count < 2 && kind !== "leading"
      ? []
      : points.slice(1).map((end, index) => ({ from: points[index], to: end }));
  const rows: ParagraphRun["rows"][number][] = [];
  if (kind === "leading" || kind === "document")
    rows.push({
      position: from,
      kind: anchors.has(from) ? "editable" : "folded",
    });
  for (let offset = 1; offset < count; offset += 1) {
    const position = from + offset;
    rows.push({
      position,
      kind: anchors.has(position)
        ? "editable"
        : offset % 2 === 1
          ? "gap-head"
          : "folded",
    });
  }
  if ((kind === "trailing" || kind === "document") && to !== from)
    rows.push({ position: to, kind: "editable" });
  return { kind, from, to, editableAnchors, gaps, rows };
}
