import { Facet, type EditorState } from "@codemirror/state";
import { tableContext } from "./context";
import { editorSearchReveal } from "../../codeMirrorSearch";
import { listContext } from "../structuredList/context";
import { listFoldAnchors, listFoldRange } from "../structuredList/folding";
import { htmlTableContext } from "./htmlContext";
import { calloutHiddenRanges } from "../callout/folding";
import type { TableRange } from "./sourceModel";
import {
  externalOwnsLine,
  indexExternalSyntax,
  type ExternalSyntaxIndex,
} from "../structuredList/syntax";

export const tablePresentationEnabled = Facet.define<boolean, boolean>({
  combine: (values) => values.some(Boolean),
});
export const htmlTablePresentationEnabled = Facet.define<boolean, boolean>({
  combine: (values) => values.some(Boolean),
});

export function tablePresentationVisible(
  state: EditorState,
  index: number,
): boolean {
  const table = tableContext(state)!.tables[index];
  return table.editable && tableVisibleInContainers(state, table.syntax);
}

export function tableVisibleInContainers(
  state: EditorState,
  syntax: TableRange,
): boolean {
  const match = state.field(editorSearchReveal, false);
  if (match && match.from < syntax.to && syntax.from < match.to) return false;
  if (
    calloutHiddenRanges(state).some(
      (range) => range.from < syntax.from && syntax.to <= range.to,
    )
  )
    return false;
  const lists = listContext(state)?.model;
  return (
    !lists ||
    !listFoldAnchors(state).some((anchor) => {
      const item = lists.items.find(
        (item) => item.prefix.full.from === anchor,
      )!;
      const folded = listFoldRange(lists, anchor);
      return (
        folded && item.syntax.from <= syntax.from && syntax.to <= item.syntax.to
      );
    })
  );
}

const ownedLines = new WeakMap<EditorState, ExternalSyntaxIndex>();

export function tablePresentationOwnsLine(
  state: EditorState,
  from: number,
): boolean {
  let ranges = ownedLines.get(state);
  if (!ranges) {
    const syntax = [
      ...(state.facet(tablePresentationEnabled)
        ? (tableContext(state)?.tables.flatMap((table, index) =>
            tablePresentationVisible(state, index) ? [table.syntax] : [],
          ) ?? [])
        : []),
      ...(state.facet(htmlTablePresentationEnabled)
        ? (htmlTableContext(state)?.tables.flatMap((entry) =>
            entry.kind === "table" &&
            tableVisibleInContainers(state, entry.table.syntax)
              ? [entry.table.syntax]
              : [],
          ) ?? [])
        : []),
    ];
    ranges = indexExternalSyntax(
      syntax.map((range) => ({
        from: state.doc.lineAt(range.from).from,
        to: state.doc.lineAt(range.to).from,
      })),
    );
    ownedLines.set(state, ranges);
  }
  return externalOwnsLine(ranges, { from, to: from });
}
