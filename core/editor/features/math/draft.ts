import { invertedEffects } from "@codemirror/commands";
import { ensureSyntaxTree } from "@codemirror/language";
import {
  Annotation,
  EditorState,
  Prec,
  StateEffect,
  StateField,
  Transaction,
  type ChangeDesc,
  type Extension,
} from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  createContainerSource,
  type ContainerAncestor,
} from "../../containerSource";
import type { MathRange } from "../../../markdown/mathSource";
import { externalSyntaxRanges } from "../../markdownContext";
import { ownsEditorInputTarget } from "../../interaction/exactPaste";
import { listNavigationComposing } from "../structuredList/navigation";
import { quoteComposing, quoteLiveEnabled } from "../quote/draft";
import { mathLiveEnabled } from "./state";
import { planMathDraftCommit } from "./draftPlan";
import { dispatchMathPlan } from "./transaction";
export interface MathDraft {
  readonly mark: MathRange;
  readonly path: readonly Pick<ContainerAncestor, "kind" | "syntax">[];
}
export const clearMathDraft = StateEffect.define<null>();

interface DraftState {
  readonly draft: MathDraft;
  readonly markers: readonly MathRange[];
  readonly prefix: string;
}
const nativeInput = Annotation.define<boolean>();
let nativeState: EditorState | null = null;

function sharedComposing(state: EditorState): boolean {
  return (
    listNavigationComposing(state) ||
    (state.facet(quoteLiveEnabled) && quoteComposing(state))
  );
}

function facts(state: EditorState, position: number): DraftState | null {
  const line = state.doc.lineAt(position);
  const tree = ensureSyntaxTree(state, state.doc.length, 50);
  if (!tree) return null;
  let node = tree.resolveInner(position, -1);
  while (node.parent && node.name !== "Paragraph" && node.name !== "Task")
    node = node.parent;
  if (
    (node.name !== "Paragraph" && node.name !== "Task") ||
    externalSyntaxRanges(state, tree).some(
      (range) => range.from <= position && position <= range.to,
    )
  )
    return null;
  for (let owner = node.parent; owner; owner = owner.parent) {
    if (
      !/^(?:Document|Blockquote|ListItem|BulletList|OrderedList|Task)$/.test(
        owner.name,
      )
    )
      return null;
    if (owner.name === "Blockquote") {
      let first = owner.firstChild;
      while (first?.name === "QuoteMark") first = first.nextSibling;
      if (
        first?.name === "Paragraph" &&
        /^\[![^\]\r\n]+\]/.test(
          state.doc.sliceString(first.from, state.doc.lineAt(first.from).to),
        )
      )
        return null;
    }
  }
  const containers = createContainerSource(state.doc, tree);
  const body = containers.bodyLine(node, line.number);
  const taskMarker = node.name === "Task" ? node.getChild("TaskMarker") : null;
  const bodyFrom =
    taskMarker && state.doc.lineAt(taskMarker.to).number === line.number
      ? Math.max(body.from, taskMarker.to)
      : body.from;
  if (
    body.partialTab ||
    !/^[ \t]*\$\$$/.test(state.doc.sliceString(bodyFrom, line.to))
  )
    return null;
  const mark = { from: line.to - 2, to: line.to };
  const path = containers.ancestors(node, line);
  const markers: MathRange[] = [];
  if (taskMarker) markers.push({ from: taskMarker.from, to: taskMarker.to });
  for (const part of path) {
    let owner = node.parent!;
    while (
      owner.from !== part.syntax.from ||
      owner.name !== (part.kind === "quote" ? "Blockquote" : "ListItem")
    )
      owner = owner.parent!;
    const marker = owner.getChild(
      part.kind === "quote" ? "QuoteMark" : "ListMark",
    )!;
    markers.push({ from: marker.from, to: marker.to });
    if (part.kind === "quote" && part.prefix)
      markers.push({ from: part.prefix.from, to: part.prefix.from + 1 });
  }
  return {
    draft: {
      mark,
      path: path.map((part) => ({ kind: part.kind, syntax: part.syntax })),
    },
    markers,
    prefix: containers.continuationPrefix(node, line.number),
  };
}

function mapDraft(
  value: DraftState | null,
  changes: ChangeDesc,
): DraftState | null {
  if (!value) return null;
  let survives = true;
  changes.iterChangedRanges((from, to) => {
    if (
      [value.draft.mark, ...value.markers].some(
        (range) =>
          (from < range.to && range.from < to) ||
          (from === to && range.from < from && from < range.to),
      )
    )
      survives = false;
  });
  if (!survives) return null;
  const map = (range: MathRange): MathRange => ({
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
    markers: value.markers.map(map),
    prefix: value.prefix,
  };
}

function sameDraft(left: DraftState, right: DraftState): boolean {
  const range = (a: MathRange, b: MathRange) =>
    a.from === b.from && a.to === b.to;
  return (
    range(left.draft.mark, right.draft.mark) &&
    left.draft.path.length === right.draft.path.length &&
    left.draft.path.every(
      (part, index) =>
        part.kind === right.draft.path[index].kind &&
        part.syntax.from === right.draft.path[index].syntax.from,
    ) &&
    left.markers.length === right.markers.length &&
    left.markers.every((part, index) => range(part, right.markers[index]))
  );
}

function ordinaryOrigin(state: EditorState, position: number): boolean {
  const tree = ensureSyntaxTree(state, state.doc.length, 50);
  if (
    !tree ||
    externalSyntaxRanges(state, tree).some(
      (range) => range.from <= position && position <= range.to,
    )
  )
    return false;
  let node = tree.resolveInner(position, -1);
  while (
    node.parent &&
    !/^(?:Paragraph|Task|Document|ListItem|Blockquote|FencedCode|CodeBlock)$/.test(
      node.name,
    )
  )
    node = node.parent;
  if (node.name === "Paragraph" || node.name === "Task") {
    const inner = tree.resolveInner(position, -1);
    if (inner.name !== "Paragraph" && inner.name !== "Task") return false;
    return true;
  }
  if (node.name === "Document")
    return /^[ \t]*$/.test(state.doc.lineAt(position).text);
  return (
    (node.name === "ListItem" || node.name === "Blockquote") &&
    position === state.doc.lineAt(position).to
  );
}

const restoreDraft = StateEffect.define<DraftState | null>({ map: mapDraft });
const drafts = StateField.define<DraftState | null>({
  create: () => null,
  update(value, transaction) {
    const state = transaction.state;
    if (!state.facet(mathLiveEnabled)) return null;
    const restored = transaction.effects
      .filter((effect) => effect.is(restoreDraft))
      .at(-1);
    if (restored) {
      const previous = restored.value;
      const actual = previous && facts(state, previous.draft.mark.to);
      return previous &&
        actual &&
        sameDraft(previous, actual) &&
        state.selection.ranges.length === 1 &&
        state.selection.main.empty &&
        state.doc.lineAt(state.selection.main.head).from ===
          state.doc.lineAt(actual.draft.mark.from).from
        ? actual
        : null;
    }
    if (transaction.effects.some((effect) => effect.is(clearMathDraft)))
      return null;
    if (value) {
      if (state.selection.ranges.length !== 1 || !state.selection.main.empty)
        return null;
      if (!transaction.docChanged && !transaction.reconfigured)
        return state.doc.lineAt(state.selection.main.head).from ===
          state.doc.lineAt(value.draft.mark.from).from
          ? value
          : null;
      const mapped = transaction.docChanged
        ? mapDraft(value, transaction.changes)
        : value;
      const actual = mapped && facts(state, mapped.draft.mark.to);
      if (
        !mapped ||
        !actual ||
        !sameDraft(mapped, actual) ||
        state.selection.ranges.length !== 1 ||
        !state.selection.main.empty ||
        state.doc.lineAt(state.selection.main.head).from !==
          state.doc.lineAt(actual.draft.mark.from).from
      )
        return null;
      return transaction.docChanged ? actual : value;
    }
    const start = transaction.startState;
    if (
      !transaction.annotation(nativeInput) ||
      transaction.annotation(Transaction.remote) ||
      !transaction.docChanged ||
      start.readOnly ||
      sharedComposing(start) ||
      start.selection.ranges.length !== 1 ||
      !start.selection.main.empty ||
      state.selection.ranges.length !== 1 ||
      !state.selection.main.empty ||
      !ordinaryOrigin(start, start.selection.main.head)
    )
      return null;
    const candidate = facts(state, state.selection.main.head);
    return candidate && candidate.draft.mark.to === state.selection.main.head
      ? candidate
      : null;
  },
});

export function mathDraftAt(state: EditorState): MathDraft | null {
  return state.field(drafts, false)?.draft ?? null;
}
let common: Extension | undefined;
export function createMathDraftCommonExtension(): Extension {
  return (common ??= [
    drafts,
    EditorState.transactionExtender.of((transaction) =>
      transaction.startState === nativeState
        ? { annotations: nativeInput.of(true) }
        : null,
    ),
    invertedEffects.of((transaction) =>
      transaction.docChanged
        ? [restoreDraft.of(transaction.startState.field(drafts))]
        : [],
    ),
  ]);
}

export function createMathDraftLiveExtension(): Extension {
  return [
    mathLiveEnabled.of(true),
    Prec.highest(
      EditorView.inputHandler.of((view, from, to, text, insert) => {
        const state = view.state;
        if (
          !state.facet(mathLiveEnabled) ||
          state.readOnly ||
          view.composing ||
          view.compositionStarted ||
          sharedComposing(state) ||
          !/^\${1,2}$/.test(text) ||
          state.selection.ranges.length !== 1 ||
          !state.selection.main.empty ||
          from !== to ||
          from !== state.selection.main.head
        )
          return false;
        const previous = nativeState;
        nativeState = state;
        let transaction: Transaction;
        try {
          transaction = insert();
        } finally {
          nativeState = previous;
        }
        if (!mathDraftAt(transaction.state)) return false;
        view.dispatch(transaction);
        return true;
      }),
    ),
  ];
}

export function runMathDraftEnter(
  view: EditorView,
  target?: EventTarget | null,
): boolean {
  const state = view.state;
  const value = state.field(drafts, false);
  if (
    !value ||
    !state.facet(mathLiveEnabled) ||
    view.composing ||
    view.compositionStarted ||
    sharedComposing(state) ||
    (target !== undefined && !ownsEditorInputTarget(view, target)) ||
    state.selection.ranges.length !== 1 ||
    !state.selection.main.empty ||
    state.selection.main.head !== value.draft.mark.to
  )
    return false;
  const actual = facts(state, value.draft.mark.to);
  if (!actual || !sameDraft(value, actual)) return false;
  if (state.readOnly) return true;
  dispatchMathPlan(
    view,
    planMathDraftCommit(state.doc, actual.draft.mark, actual.prefix),
    "input",
    [clearMathDraft.of(null)],
    undefined,
    true,
  );
  return true;
}
