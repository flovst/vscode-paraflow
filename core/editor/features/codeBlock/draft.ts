import { invertedEffects, isolateHistory } from "@codemirror/commands";
import { ensureSyntaxTree } from "@codemirror/language";
import {
  Annotation,
  ChangeSet,
  EditorSelection,
  EditorState,
  Prec,
  StateEffect,
  StateField,
  Transaction,
  type ChangeDesc,
  type Extension,
  type TransactionSpec,
} from "@codemirror/state";
import { Direction, keymap, type EditorView } from "@codemirror/view";
import {
  createContainerSource,
  type ContainerAncestor,
} from "../../containerSource";
import { externalSyntaxRanges } from "../../markdownContext";
import { ordinaryInlineBodyAllowsCaret } from "../paragraph";
import { quoteComposing, quoteLiveEnabled } from "../quote/draft";
import { listNavigationComposing } from "../structuredList/navigation";
import { codeContext } from "./context";
import { planCodeDraftCommit } from "./draftPlan";
import type { CodeRange } from "./model";
import { codeLiveEnabled } from "./state";
import { dispatchCodePlan } from "./transaction";
import { calloutQuoteHeader } from "../callout/sourceModel";
import { setHistorySelection } from "../../interaction/historySelection";

export interface CodeDraft {
  readonly mark: CodeRange;
  readonly path: readonly Pick<ContainerAncestor, "kind" | "syntax">[];
}

interface DraftState {
  readonly draft: CodeDraft;
  readonly ownerMarkers: readonly CodeRange[];
}

export const clearCodeDraft = StateEffect.define<null>();
const draftArrow = Annotation.define<boolean>();

function composing(state: EditorState): boolean {
  return (
    listNavigationComposing(state) ||
    (state.facet(quoteLiveEnabled) && quoteComposing(state))
  );
}

function draftFacts(state: EditorState, position: number): DraftState | null {
  const line = state.doc.lineAt(position);
  const tree = ensureSyntaxTree(state, line.to, 50);
  if (!tree) return null;
  let node = tree.resolveInner(position, position === line.to ? -1 : 1);
  while (node.parent && node.name !== "FencedCode") node = node.parent;
  if (node.name !== "FencedCode") return null;
  const mark = node.getChild("CodeMark")!;
  if (state.doc.lineAt(mark.from).from !== line.from) return null;
  if (
    externalSyntaxRanges(state, tree, line.to).some(
      (range) => range.from <= mark.from && mark.from <= range.to,
    )
  )
    return null;
  const containers = createContainerSource(state.doc, tree, line.to);
  const ancestors = containers.ancestors(node, line);
  const ownerMarkers: CodeRange[] = [];
  for (const part of ancestors) {
    let owner = node.parent!;
    while (
      owner.from !== part.syntax.from ||
      owner.name !== (part.kind === "quote" ? "Blockquote" : "ListItem")
    )
      owner = owner.parent!;
    if (part.kind === "quote") {
      const callout = calloutQuoteHeader(state.doc, owner);
      if (callout && !callout.header) return null;
    }
    const token = owner.getChild(
      part.kind === "quote" ? "QuoteMark" : "ListMark",
    )!;
    ownerMarkers.push({ from: token.from, to: token.to });
    if (part.kind === "quote" && part.prefix)
      ownerMarkers.push({ from: part.prefix.from, to: part.prefix.from + 1 });
  }
  return {
    draft: {
      mark: { from: mark.from, to: mark.to },
      path: ancestors.map((part) => ({ kind: part.kind, syntax: part.syntax })),
    },
    ownerMarkers,
  };
}

function survives(range: CodeRange, changes: ChangeDesc): boolean {
  let valid = true;
  changes.iterChangedRanges((from, to) => {
    if (
      (from < range.to && range.from < to) ||
      (from === to && range.from < from && from < range.to)
    )
      valid = false;
  });
  return valid;
}

function mapDraft(
  value: DraftState | null,
  changes: ChangeDesc,
): DraftState | null {
  if (
    !value ||
    [value.draft.mark, ...value.ownerMarkers].some(
      (range) => !survives(range, changes),
    )
  )
    return null;
  const map = (range: CodeRange): CodeRange => ({
    from: changes.mapPos(range.from, 1),
    to: changes.mapPos(range.to, -1),
  });
  return {
    draft: {
      mark: map(value.draft.mark),
      path: value.draft.path.map((part) => ({
        kind: part.kind,
        syntax: map(part.syntax),
      })),
    },
    ownerMarkers: value.ownerMarkers.map(map),
  };
}

function sameIdentity(
  mapped: DraftState,
  actual: DraftState,
  allowExtension: boolean,
): boolean {
  const range = (left: CodeRange, right: CodeRange) =>
    left.from === right.from && left.to === right.to;
  return (
    mapped.draft.mark.from === actual.draft.mark.from &&
    (mapped.draft.mark.to === actual.draft.mark.to ||
      (allowExtension && mapped.draft.mark.to < actual.draft.mark.to)) &&
    mapped.draft.path.length === actual.draft.path.length &&
    mapped.draft.path.every(
      (part, index) =>
        part.kind === actual.draft.path[index].kind &&
        part.syntax.from === actual.draft.path[index].syntax.from,
    ) &&
    mapped.ownerMarkers.length === actual.ownerMarkers.length &&
    mapped.ownerMarkers.every((part, index) =>
      range(part, actual.ownerMarkers[index]),
    )
  );
}

function ordinaryOrigin(state: EditorState, position: number): boolean {
  const line = state.doc.lineAt(position);
  const tree = ensureSyntaxTree(state, line.to, 50);
  if (
    !tree ||
    externalSyntaxRanges(state, tree, line.to).some(
      (range) => range.from <= position && position <= range.to,
    )
  )
    return false;
  let node = tree.resolveInner(position, -1);
  while (
    node.parent &&
    !/^(?:Paragraph|Task|FencedCode|CodeBlock|ListItem|Blockquote|Document)$/.test(
      node.name,
    )
  )
    node = node.parent;
  if (node.name === "Paragraph" || node.name === "Task")
    return ordinaryInlineBodyAllowsCaret(state, tree, node, position);
  if (node.name === "Document") return /^[ \t]*$/.test(line.text);
  return (
    (node.name === "ListItem" || node.name === "Blockquote") &&
    position === line.to
  );
}

const restoreDraft = StateEffect.define<DraftState | null>({ map: mapDraft });
const drafts = StateField.define<DraftState | null>({
  create: () => null,
  update(value, transaction) {
    if (transaction.effects.some((effect) => effect.is(clearCodeDraft)))
      return null;
    const restored = transaction.effects
      .filter((effect) => effect.is(restoreDraft))
      .at(-1);
    if (restored) return restored.value;
    if (!transaction.docChanged) return value;
    const start = transaction.startState;
    if (!start.facet(codeLiveEnabled)) return null;
    if (value) {
      const mapped = mapDraft(value, transaction.changes);
      const actual =
        mapped && draftFacts(transaction.state, mapped.draft.mark.from);
      const extended =
        transaction.annotation(Transaction.userEvent) === "input.type" &&
        start.selection.ranges.length === 1 &&
        start.selection.main.empty &&
        start.selection.main.head === value.draft.mark.to;
      return mapped && actual && sameIdentity(mapped, actual, extended)
        ? actual
        : null;
    }
    if (
      transaction.annotation(Transaction.userEvent) !== "input.type" ||
      start.readOnly ||
      composing(start) ||
      start.selection.ranges.length !== 1 ||
      !start.selection.main.empty ||
      transaction.newSelection.ranges.length !== 1 ||
      !transaction.newSelection.main.empty
    )
      return null;
    const position = start.selection.main.head;
    let local = false;
    let count = 0;
    transaction.changes.iterChanges((from, to, _fromB, _toB, inserted) => {
      count += 1;
      local =
        from === position &&
        to === position &&
        inserted.length > 0 &&
        inserted.lines === 1;
    });
    if (count !== 1 || !local || !ordinaryOrigin(start, position)) return null;
    const facts = draftFacts(
      transaction.state,
      transaction.newSelection.main.head,
    );
    return facts && facts.draft.mark.from <= transaction.newSelection.main.head
      ? facts
      : null;
  },
});

export function codeDraftAt(state: EditorState): CodeDraft | null {
  return state.field(drafts, false)?.draft ?? null;
}

const common: Extension = [
  drafts,
  invertedEffects.of((transaction) =>
    transaction.docChanged
      ? [restoreDraft.of(transaction.startState.field(drafts))]
      : [],
  ),
];

export function createCodeDraftCommonExtension(): Extension {
  return common;
}

export function runCodeDraftEnter(view: EditorView): boolean {
  const state = view.state;
  const draft = codeDraftAt(state);
  if (
    !draft ||
    !state.facet(codeLiveEnabled) ||
    view.composing ||
    view.compositionStarted ||
    composing(state) ||
    state.selection.ranges.length !== 1 ||
    !state.selection.main.empty ||
    state.selection.main.head !== state.doc.lineAt(draft.mark.from).to
  )
    return false;
  if (state.readOnly) return true;
  const model = codeContext(state);
  const plan = model && planCodeDraftCommit(model, draft, "enter");
  if (!plan) return false;
  dispatchCodePlan(view, plan, "input", [
    clearCodeDraft.of(null),
    setHistorySelection.of(
      EditorSelection.single(plan.selection.anchor, plan.selection.head),
    ),
  ]);
  return true;
}

function moveDraft(
  view: EditorView,
  direction: "left" | "right" | "up" | "down",
): boolean {
  const state = view.state;
  const draft = codeDraftAt(state);
  if (
    !draft ||
    !state.facet(codeLiveEnabled) ||
    state.readOnly ||
    view.composing ||
    view.compositionStarted ||
    composing(state) ||
    state.selection.ranges.length !== 1 ||
    !state.selection.main.empty ||
    state.doc.lineAt(state.selection.main.head).from !==
      state.doc.lineAt(draft.mark.from).from
  )
    return false;
  const range = state.selection.main;
  const vertical = direction === "up" || direction === "down";
  const forward = vertical
    ? direction === "down"
    : (direction === "right") ===
      (view.textDirectionAt(range.head) === Direction.LTR);
  let moved = vertical
    ? view.moveVertically(range, forward)
    : view.moveByChar(range, forward);
  if (vertical && moved.head === range.head)
    moved = view.moveToLineBoundary(range, forward);
  if (moved.eq(range, true)) return false;
  view.dispatch({
    selection: EditorSelection.create([moved]),
    scrollIntoView: true,
    annotations: [Transaction.userEvent.of("select"), draftArrow.of(true)],
  });
  return true;
}

function leaveFilter(
  transaction: Transaction,
): Transaction | readonly TransactionSpec[] {
  const start = transaction.startState;
  const draft = codeDraftAt(start);
  if (
    !draft ||
    !start.facet(codeLiveEnabled) ||
    start.readOnly ||
    transaction.docChanged ||
    transaction.reconfigured ||
    !transaction.selection ||
    composing(start) ||
    composing(transaction.state) ||
    start.selection.ranges.length !== 1 ||
    !start.selection.main.empty ||
    transaction.newSelection.ranges.length !== 1 ||
    !transaction.newSelection.main.empty ||
    (transaction.annotation(Transaction.userEvent) !== "select.pointer" &&
      !transaction.annotation(draftArrow))
  )
    return transaction;
  const line = start.doc.lineAt(draft.mark.from);
  if (
    start.doc.lineAt(start.selection.main.head).from !== line.from ||
    start.doc.lineAt(transaction.newSelection.main.head).from === line.from
  )
    return transaction;
  const model = codeContext(start);
  const plan = model && planCodeDraftCommit(model, draft, "leave");
  if (!plan) return transaction;
  const changes = ChangeSet.of(plan.changes, start.doc.length);
  const selection = transaction.newSelection.map(changes, 1);
  return [
    transaction,
    {
      changes,
      selection,
      effects: [clearCodeDraft.of(null), setHistorySelection.of(selection)],
      annotations: isolateHistory.of("full"),
      sequential: true,
    },
  ];
}

export function createCodeBlockDraftLiveExtension(): Extension {
  return [
    codeLiveEnabled.of(true),
    Prec.lowest(EditorState.transactionFilter.of(leaveFilter)),
    Prec.highest(
      keymap.of(
        (["left", "right", "up", "down"] as const).map((direction) => ({
          key: `Arrow${direction[0].toUpperCase()}${direction.slice(1)}`,
          run: (view) => moveDraft(view, direction),
        })),
      ),
    ),
  ];
}
