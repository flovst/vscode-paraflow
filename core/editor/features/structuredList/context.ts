import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import {
  StateField,
  type EditorState,
  type StateEffect,
} from "@codemirror/state";
import { externalSyntaxRanges, type MarkdownTree } from "../../markdownContext";
import type { ListBodyRow, ListModel, SourceRange } from "./model";
import { buildListModel } from "./sourceModel";
import {
  createdListBodyValidator,
  listCreatedBodies,
  registerCreatedListBodies,
} from "./state";
import { markdownColumns } from "./prefix";
import { type CreatedListBody } from "./editPlan";
import { rawHtmlOwnedPositions } from "../paragraph";
import { quoteDraftAt, quoteLiveEnabled } from "../quote/draft";
import { listBlankRuns, type ListBlankRun } from "./blankRuns";

function pendingDraft(state: EditorState) {
  return state.facet(quoteLiveEnabled) ? quoteDraftAt(state) : null;
}

/** Retains the existing input owner while a newly typed QuoteMark is literal. */
export function listModelWithPendingBody(
  model: ListModel,
  pending: {
    readonly ownerFrom: number;
    readonly markerFrom: number;
    readonly bodyKind: ListBodyRow["kind"];
  } | null,
): ListModel {
  if (!pending) return model;
  const item = model.items.findIndex(
    (owner) => owner.prefix.full.from === pending.ownerFrom,
  );
  if (item < 0) throw new Error("Pending list body has no source owner");
  const line = model.source.lineAt(pending.markerFrom);
  const row: ListBodyRow = {
    item,
    lineNumber: line.number,
    line: { from: line.from, to: line.to },
    body: { from: pending.markerFrom, to: line.to },
    syntax: { from: pending.markerFrom, to: line.to },
    kind: pending.bodyKind,
  };
  return {
    ...model,
    rows: [
      ...model.rows.filter((entry) => entry.line.from !== line.from),
      row,
    ].sort((left, right) => left.line.from - right.line.from),
    opaque: model.opaque.filter(
      (leaf) =>
        !(
          leaf.item === item &&
          leaf.kind === "Blockquote" &&
          leaf.syntax.from === pending.markerFrom
        ),
    ),
  };
}

export interface ListContext {
  readonly model: ListModel;
  readonly tree: MarkdownTree;
  readonly excluded: readonly SourceRange[];
  readonly rows: readonly ListBodyRow[];
  readonly createdBodies: readonly CreatedListBody[];
  readonly blankRuns: readonly ListBlankRun[];
}

export const listContextState = StateField.define<ListContext | null>({
  create: buildContext,
  update(value, transaction) {
    return !value ||
      transaction.docChanged ||
      transaction.reconfigured ||
      syntaxTree(transaction.startState) !== syntaxTree(transaction.state) ||
      listCreatedBodies(transaction.startState) !==
        listCreatedBodies(transaction.state) ||
      pendingDraft(transaction.startState) !== pendingDraft(transaction.state)
      ? buildContext(transaction.state)
      : value;
  },
});

function buildContext(state: EditorState): ListContext | null {
  const tree = ensureSyntaxTree(state, state.doc.length, 50);
  if (!tree) return null;
  const excluded = externalSyntaxRanges(state, tree);
  const draft = pendingDraft(state);
  const model = listModelWithPendingBody(
    buildListModel(state.doc, tree, excluded),
    draft?.owner?.kind === "list"
      ? {
          ownerFrom: draft.owner.from,
          markerFrom: draft.markerFrom,
          bodyKind: draft.owner.bodyKind,
        }
      : null,
  );
  const rows = new Map(model.rows.map((row) => [row.line.from, row]));
  const createdBodies: CreatedListBody[] = [];
  const records = listCreatedBodies(state);
  if (records.length) {
    const validBody = createdListBodyValidator(state.doc, tree, excluded);
    for (const record of records) {
      const line = state.doc.lineAt(record.bodyFrom);
      const item = model.items.findIndex(
        (entry) => entry.prefix.full.from === record.ownerFrom,
      );
      if (
        item < 0 ||
        !validBody(record) ||
        model.opaque.some(
          (leaf) =>
            leaf.item === item &&
            leaf.owned.from <= line.to &&
            line.from <= leaf.owned.to,
        )
      )
        continue;
      const existing = rows.get(line.from);
      if (existing) {
        if (existing.item === item) createdBodies.push(record);
        continue;
      }
      createdBodies.push(record);
      rows.set(line.from, {
        item,
        lineNumber: line.number,
        line: { from: line.from, to: line.to },
        body: { from: record.bodyFrom, to: line.to },
        syntax: { from: line.from, to: line.to },
        kind: record.kind,
      });
    }
  }
  const blankRuns = listBlankRuns(model, createdBodies);
  const staticBodies = blankRuns.flatMap((run) => run.bodies);
  for (const row of staticBodies)
    if (!rows.has(row.line.from)) rows.set(row.line.from, row);
  return {
    model: {
      ...model,
      rows: [...model.rows, ...staticBodies].sort(
        (left, right) => left.line.from - right.line.from,
      ),
    },
    tree,
    excluded,
    rows: [...rows.values()].sort(
      (left, right) => left.line.from - right.line.from,
    ),
    createdBodies,
    blankRuns,
  };
}

export function listContext(state: EditorState): ListContext | null {
  return state.field(listContextState, false) ?? null;
}

export function listBodyRowAt(
  context: ListContext,
  position: number,
): ListBodyRow | null {
  const line = context.model.source.lineAt(position);
  return context.rows.find((row) => row.line.from === line.from) ?? null;
}

export function normalizeListBodyCaret(
  state: EditorState,
  position: number,
): number {
  const context = listContext(state);
  const row = context && listBodyRowAt(context, position);
  return row ? Math.max(row.body.from, position) : position;
}

/** Reconstructs the saved source row before Live normalizes its caret. */
export function restoreListSelection(
  state: EditorState,
  selection: { readonly anchor: number; readonly head: number },
): readonly StateEffect<readonly CreatedListBody[]>[] {
  const { anchor, head } = selection;
  const line = state.doc.lineAt(head);
  if (anchor !== head || head !== line.to) return [];
  const context = listContext(state) ?? buildContext(state);
  if (!context || listBodyRowAt(context, head)) return [];
  const { model, tree, excluded } = context;
  const previous = model.rows.findLast((row) => row.lineNumber < line.number);
  const candidate = model.items.findLastIndex(
    (item) => item.lineNumber < line.number,
  );
  if (candidate < 0) return [];
  const valid = createdListBodyValidator(state.doc, tree, excluded);
  for (
    let index: number | null = candidate;
    index !== null;
    index = model.items[index].parent
  ) {
    const item = model.items[index];
    if (
      model.opaque.some(
        (leaf) =>
          leaf.item === index &&
          leaf.owned.from <= line.to &&
          line.from <= leaf.owned.to,
      )
    )
      continue;
    let node = tree.resolveInner(item.syntax.from, 1);
    while (node.name !== "ListItem" || node.from !== item.syntax.from)
      node = node.parent!;
    if (rawHtmlOwnedPositions(state, tree, [head], excluded, node).has(head))
      continue;
    const scope = model.containerLine(index, line.number);
    const initial = model.source.line(item.lineNumber);
    const origin = model.containerLine(index, item.lineNumber).origin;
    const column = markdownColumns(
      model.source.sliceString(line.from, line.to),
    );
    if (
      column <
      markdownColumns(model.source.sliceString(initial.from, origin)) +
        item.syntaxIndentColumns
    )
      continue;
    const record: CreatedListBody = {
      lineFrom: line.from,
      bodyFrom: head,
      ownerFrom: item.prefix.full.from,
      kind:
        previous?.lineNumber === line.number - 1 &&
        previous.item === index &&
        previous.kind !== "additional"
          ? "continuation"
          : "additional",
    };
    if (
      /^[ \t]*$/.test(model.source.sliceString(scope.origin, line.to)) &&
      valid(record)
    )
      return [registerCreatedListBodies.of([record])];
  }
  return [];
}
