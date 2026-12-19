import { ensureSyntaxTree } from "@codemirror/language";
import type { EditorState, StateEffect } from "@codemirror/state";
import { externalSyntaxRanges } from "../../markdownContext";
import type { CreatedQuoteBody } from "./editPlan";
import { buildQuoteModel } from "./sourceModel";
import { registerCreatedQuoteBodies } from "./state";

export function restoreQuoteSelection(
  state: EditorState,
  selection: { readonly anchor: number; readonly head: number },
): readonly StateEffect<readonly CreatedQuoteBody[]>[] {
  const { anchor, head } = selection;
  if (anchor !== head || head !== state.doc.lineAt(head).to) return [];
  const tree = ensureSyntaxTree(state, state.doc.length, 50);
  if (!tree) return [];
  const excluded = externalSyntaxRanges(state, tree);
  const model = buildQuoteModel(state.doc, tree, excluded);
  const row = model.rows.find(
    (entry) => entry.bodyFrom === head && entry.line.to === head,
  );
  if (!row) return [];
  const previous = model.rows.findLast(
    (entry) => entry.quote === row.quote && entry.line.to < row.line.from,
  );
  return [
    registerCreatedQuoteBodies.of([
      {
        lineFrom: row.line.from,
        bodyFrom: head,
        ownerFrom: model.quotes[row.quote].syntax.from,
        kind:
          previous?.line.to === row.line.from - 1 &&
          previous.bodyFrom !== previous.line.to
            ? "soft"
            : "paragraph",
      },
    ]),
  ];
}
