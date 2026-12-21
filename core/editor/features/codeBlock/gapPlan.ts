import { ensureSyntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import type { MarkdownNode } from "../../markdownContext";
import { firstEndingAtOrAfter, paragraphCreatedBodies, paragraphRuns } from "../paragraph";
import { listBodyRowAt, listContext } from "../structuredList/context";
import { exitDeletion } from "../structuredList/exitSpacing";
import { quoteBodyRowAt, quoteContext } from "../quote/context";
import { codeContext } from "./context";
import { codeDraftAt } from "./draft";
import { finishCodePlan, type CodeEditPlan } from "./editPlan";

export interface CodeNavigationEntry {
  readonly from: number;
  readonly to: number;
  readonly bodyFrom: number | null;
  readonly bodyTo: number | null;
  readonly code: number | null;
}

/** Actual block siblings, with container marker nodes omitted, prove adjacency. */
export function codeNavigationEntries(
  state: EditorState,
): readonly CodeNavigationEntry[] {
  const model = codeContext(state);
  const tree = model && ensureSyntaxTree(state, state.doc.length, 50);
  if (!model || !tree) return [];
  const draft = codeDraftAt(state);
  const lists = listContext(state);
  const quotes = quoteContext(state);
  const entries: CodeNavigationEntry[] = [];
  const visit = (node: MarkdownNode): void => {
    if (
      [
        "Document",
        "Blockquote",
        "BulletList",
        "OrderedList",
        "ListItem",
      ].includes(node.name)
    ) {
      const before = entries.length;
      for (let child = node.firstChild; child; child = child.nextSibling)
        visit(child);
      if (
        entries.length === before &&
        (node.name === "Blockquote" || node.name === "ListItem")
      ) {
        const list = lists && listBodyRowAt(lists, node.from);
        const quote = quotes && quoteBodyRowAt(quotes, node.from);
        const from = list?.body.from ?? quote?.bodyFrom ?? null;
        entries.push({
          from: node.from,
          to: node.to,
          bodyFrom: from,
          bodyTo: from,
          code: null,
        });
      }
      return;
    }
    if (node.name === "QuoteMark" || node.name === "ListMark") return;
    const index = model.blocks.findIndex(
      (block) => block.syntax.from === node.from && block.syntax.to === node.to,
    );
    const block = index < 0 ? null : model.blocks[index];
    if (block && (!draft || block.opening?.mark.from !== draft.mark.from)) {
      entries.push({
        from: node.from,
        to: node.to,
        bodyFrom:
          block.rows[0]?.partialTab?.from ??
          block.rows[0]?.body.from ??
          block.opening!.line.to,
        bodyTo: block.rows.at(-1)?.body.to ?? block.opening!.line.to,
        code: index,
      });
      return;
    }
    let bodyFrom: number | null = null;
    if (node.name === "Paragraph") {
      const list = lists && listBodyRowAt(lists, node.from);
      const quote = quotes && quoteBodyRowAt(quotes, node.from);
      if (list) bodyFrom = Math.max(node.from, list.body.from);
      else if (quote) bodyFrom = Math.max(node.from, quote.bodyFrom);
      else if (node.parent?.name === "Document") bodyFrom = node.from;
    }
    entries.push({
      from: node.from,
      to: node.to,
      bodyFrom,
      bodyTo: bodyFrom === null ? null : node.to,
      code: null,
    });
  };
  visit(tree.topNode);
  const empty = new Set(paragraphCreatedBodies(state));
  // After reopening, document gaps have static paragraph anchors only.
  const runs = paragraphRuns(state);
  for (const block of model.blocks) {
    if (!block.closing) continue;
    const from = block.closing.line.to;
    const run = runs[firstEndingAtOrAfter(runs, from + 1)];
    if (run?.kind === "middle" && run.from === from)
      for (const anchor of run.editableAnchors) empty.add(anchor);
  }
  for (const record of lists?.createdBodies ?? []) empty.add(record.bodyFrom);
  for (const row of lists?.rows ?? [])
    if (row.kind === "marker" && row.body.from === row.body.to)
      empty.add(row.body.from);
  for (const record of quotes?.createdBodies ?? []) empty.add(record.bodyFrom);
  for (const position of empty)
    if (
      !entries.some((entry) => entry.from <= position && position <= entry.to)
    )
      entries.push({
        from: position,
        to: position,
        bodyFrom: position,
        bodyTo: position,
        code: null,
      });
  return entries.sort((left, right) => left.from - right.from);
}

export function planCodeGapBackspace(
  state: EditorState,
  position: number,
): CodeEditPlan | null {
  const model = codeContext(state);
  if (!model) return null;
  // An empty list marker has its own Backspace action, even after a fence.
  const lists = listContext(state);
  const row = lists && listBodyRowAt(lists, position);
  if (row?.kind === "marker" && row.body.from === position && row.body.to === position)
    return null;
  const entries = codeNavigationEntries(state);
  const after = entries.findIndex(
    (entry) => entry.code === null && entry.bodyFrom === position,
  );
  const previous = entries[after - 1];
  if (!previous || previous.code === null) return null;
  const block = model.blocks[previous.code];
  if (!block.closing) return null;
  if (row?.kind === "additional" && row.body.from === position && row.body.to === position) {
    const change = exitDeletion(state, row.line.from);
    if (change) return finishCodePlan([change], previous.bodyTo!);
  }
  const line = state.doc.lineAt(position);
  const closing = state.doc.lineAt(block.closing.line.to);
  const changes =
    line.number > closing.number + 1
      ? [
          {
            from: state.doc.line(line.number - 1).from,
            to: line.from,
            insert: "",
          },
        ]
      : [];
  return finishCodePlan(changes, previous.bodyTo!);
}
