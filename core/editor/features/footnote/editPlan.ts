import type { FootnoteSourceIndex } from "../../../markdown/footnoteSource";

export interface FootnoteEditPlan {
  readonly change: {
    readonly from: number;
    readonly to: number;
    readonly insert: string;
  };
  readonly selection: { readonly anchor: number; readonly head: number };
}

export function planFootnoteBodyReplace(
  index: FootnoteSourceIndex,
  definition: number,
  selection: { readonly anchor: number; readonly head: number },
  insert: string,
): FootnoteEditPlan | null {
  if (/[\r\n]/.test(insert)) return null;
  const from = Math.min(selection.anchor, selection.head);
  const to = Math.max(selection.anchor, selection.head);
  const row = index.definitions[definition].rows.find(
    (row) => row.editable && row.body.from <= from && to <= row.body.to,
  );
  if (!row || index.source.sliceString(from, to) === insert) return null;
  const caret = from + insert.length;
  return {
    change: { from, to, insert },
    selection: { anchor: caret, head: caret },
  };
}
