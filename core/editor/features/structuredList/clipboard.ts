import type { ListModel } from "./model";
import type { ListSelection } from "./editPlan";
import { listBodyDelimiter } from "./sourceModel";

export function serializeListSelection(
  model: ListModel,
  selection: ListSelection,
  mode: "live-preview" | "source" = "live-preview",
): string {
  const from = Math.min(selection.anchor, selection.head);
  const to = Math.max(selection.anchor, selection.head);
  if (mode === "source" || (from === 0 && to === model.source.length))
    return model.source.sliceString(from, to);
  let result = "";
  let cursor = from;
  const delimiters = [
    ...model.items.flatMap((item) =>
      item.prefix.delimiter ? [item.prefix.delimiter] : [],
    ),
    ...model.rows
      .filter((row) => row.kind !== "marker")
      .flatMap((row) => {
        const delimiter = listBodyDelimiter(model, row);
        return delimiter ? [delimiter] : [];
      }),
  ].sort((left, right) => left.from - right.from);
  for (const delimiter of delimiters) {
    if (delimiter.from < from || delimiter.to > to) continue;
    result += model.source.sliceString(cursor, delimiter.from);
    cursor = delimiter.to;
  }
  return result + model.source.sliceString(cursor, to);
}
