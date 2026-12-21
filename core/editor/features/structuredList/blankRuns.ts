import { partitionParagraphRun } from "../../../markdown/paragraphRuns";
import type { Line } from "@codemirror/state";
import type { CreatedListBody } from "./editPlan";
import { listOpaqueInScope } from "./editPlan";
import type { ListBodyRow, ListItem, ListModel } from "./model";
import { markdownColumns } from "./prefix";

export interface ListBlankRun {
  readonly rows: readonly {
    readonly lineNumber: number;
    readonly from: number;
    readonly kind: "gap-head" | "editable" | "folded";
  }[];
  readonly bodies: readonly ListBodyRow[];
  readonly opaqueBoundary?: { readonly before: number; readonly after: number };
}

function connectedItems(
  model: ListModel,
  left: number,
  right: number,
): boolean {
  while (
    left !== right &&
    model.items[left].group !== model.items[right].group
  ) {
    const ascendLeft = model.items[left].depth >= model.items[right].depth;
    const parent = model.items[ascendLeft ? left : right].parent;
    if (parent === null) return false;
    if (ascendLeft) left = parent;
    else right = parent;
  }
  return true;
}

function opaqueSeparators(
  model: ListModel,
  created: readonly CreatedListBody[],
): ListBlankRun[] {
  const leaves = model.opaque.filter((leaf) =>
    [
      "Blockquote",
      "FencedCode",
      "CodeBlock",
      "Table",
      "HTMLBlock",
      "MathBlock",
    ].includes(leaf.kind),
  );
  if (!leaves.length) return [];
  type Edge = { item: number; at: number; opaque: boolean };
  const starts = new Map<number, Edge>();
  const ends = new Map<number, Edge>();
  for (const row of model.rows) {
    starts.set(row.lineNumber, {
      item: row.item,
      at: row.body.from,
      opaque: false,
    });
    ends.set(row.lineNumber, {
      item: row.item,
      at: row.body.to,
      opaque: false,
    });
  }
  for (const leaf of leaves) {
    const first = model.source.lineAt(leaf.owned.from).number;
    const last = model.source.lineAt(leaf.owned.to).number;
    starts.set(first, { item: leaf.item, at: leaf.syntax.from, opaque: true });
    ends.set(last, { item: leaf.item, at: leaf.syntax.to, opaque: true });
  }
  const createdLines = new Set(created.map((entry) => entry.lineFrom));
  const runs: ListBlankRun[] = [];
  for (const [number, before] of ends) {
    const after = starts.get(number + 2);
    if (
      !after ||
      (!before.opaque && !after.opaque) ||
      !connectedItems(model, before.item, after.item)
    )
      continue;
    const line = model.source.line(number + 1);
    const scope = model.containerLine(before.item, line.number);
    if (
      createdLines.has(line.from) ||
      scope.ancestors.some((part) => part.kind === "quote" && !part.prefix) ||
      !/^[ \t]*$/.test(model.source.sliceString(scope.origin, line.to)) ||
      model.opaque.some(
        (leaf) =>
          leaf.owned.from <= line.from &&
          line.from < leaf.owned.to &&
          listOpaqueInScope(model, before.item, leaf),
      )
    )
      continue;
    runs.push({
      rows: [{ lineNumber: line.number, from: line.from, kind: "gap-head" }],
      bodies: [],
      opaqueBoundary: { before: before.at, after: after.at },
    });
  }
  return runs;
}

/** Shares the paragraph rhythm only inside a connected source list scope. */
export function listBlankRuns(
  model: ListModel,
  created: readonly CreatedListBody[],
): ListBlankRun[] {
  const runs = opaqueSeparators(model, created);
  // Treat an exited body as a boundary. Its two sides may belong to
  // different parsed lists, or be separated by newly pasted blank lines.
  const exits = created
    .filter((body) => body.markerExit)
    .map((body) => {
      const line = model.source.lineAt(body.lineFrom);
      const item = model.items.findIndex(
        (entry: ListItem) => entry.prefix.full.from === body.ownerFrom,
      );
      return { item, lineNumber: line.number, line, exit: true };
    });
  const rows = exits.length
    ? [...model.rows, ...exits].sort((left, right) => left.lineNumber - right.lineNumber)
    : model.rows;
  for (let index = 1; index < rows.length; index++) {
    const before = rows[index - 1];
    const after = rows[index];
    if (after.lineNumber <= before.lineNumber + 1) continue;
    if (
      !("exit" in before || "exit" in after) &&
      !connectedItems(model, before.item, after.item)
    )
      continue;
    if (
      model.opaque.some(
        (leaf) =>
          listOpaqueInScope(model, before.item, leaf) &&
          leaf.owned.from < after.line.from &&
          before.line.to < leaf.owned.to,
      )
    )
      continue;
    const blanks: Line[] = [];
    for (
      let number = before.lineNumber + 1;
      number < after.lineNumber;
      number++
    ) {
      const line = model.source.line(number);
      const scope = model.containerLine(before.item, number);
      if (
        scope.ancestors.some((part) => part.kind === "quote" && !part.prefix) ||
        !/^[ \t]*$/.test(model.source.sliceString(scope.origin, line.to))
      )
        break;
      blanks.push(line);
    }
    if (blanks.length !== after.lineNumber - before.lineNumber - 1) continue;
    const explicitAnchors = created
      .filter((record) => blanks.some((line) => line.from === record.lineFrom))
      .map(
        (record) =>
          model.source.lineAt(record.bodyFrom).number - before.lineNumber,
      );
    const partition = partitionParagraphRun({
      kind: "middle",
      from: 0,
      to: blanks.length + 1,
      explicitAnchors,
    })!;
    runs.push({
      rows: partition.rows.map((row) => ({
        lineNumber: blanks[row.position - 1].number,
        from: blanks[row.position - 1].from,
        kind: row.kind,
      })),
      bodies: partition.editableAnchors.map((anchor) => {
        const line = blanks[anchor - 1];
        const record = created.find((entry) => entry.lineFrom === line.from);
        let owner = before.item;
        const column = markdownColumns(
          model.source.sliceString(line.from, line.to),
        );
        while (model.items[owner].parent !== null) {
          const item = model.items[owner];
          const initial = model.source.line(item.lineNumber);
          const origin = model.containerLine(owner, item.lineNumber).origin;
          if (
            column >=
            markdownColumns(model.source.sliceString(initial.from, origin)) +
              item.syntaxIndentColumns
          )
            break;
          owner = item.parent!;
        }
        return {
          item: record
            ? model.items.findIndex(
                (item) => item.prefix.full.from === record.ownerFrom,
              )
            : owner,
          lineNumber: line.number,
          line: { from: line.from, to: line.to },
          body: { from: record?.bodyFrom ?? line.to, to: line.to },
          syntax: { from: line.from, to: line.to },
          kind: record?.kind ?? "additional",
        };
      }),
    });
  }
  return runs.sort((left, right) => left.rows[0].from - right.rows[0].from);
}
