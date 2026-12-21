import { invertedEffects } from "@codemirror/commands";
import {
  StateEffect,
  EditorSelection,
  type Transaction,
} from "@codemirror/state";

export const setHistorySelection = StateEffect.define<EditorSelection>({
  // Inverse effects describe the pre-edit document. A native history rebase
  // can target a shorter document after deleting a final list marker.
  map: (selection, changes) =>
    selection.ranges.some((range) => range.to > changes.length)
      ? undefined
      : selection.map(changes),
});

// The history changes supply mapped positions and the end of grouped input.
// Keep only the original direction and any unchanged prefix in the replacement.
const replacementHistory = StateEffect.define<{
  redo: boolean;
  reverse: boolean;
  fromOffset: number;
}>();

function replacementSelection(transaction: Transaction) {
  // Grouped composition can contribute several records; the earliest range
  // is last because CM prepends the newest inverse effects when joining.
  for (let i = transaction.effects.length - 1; i >= 0; i--) {
    const effect = transaction.effects[i];
    if (effect.is(replacementHistory)) return effect.value;
  }
}

function replacementBounds(transaction: Transaction) {
  let from = -1,
    to = 0,
    newFrom = 0,
    newTo = 0;
  transaction.changes.iterChangedRanges((a, b, c, d) => {
    if (from === -1) {
      from = a;
      newFrom = c;
    }
    to = b;
    newTo = d;
  });
  return { from, to, newFrom, newTo };
}

export function explicitHistorySelection(
  transaction: Transaction,
): EditorSelection | null {
  for (const effect of transaction.effects)
    if (effect.is(setHistorySelection)) return effect.value;
  const replacement = replacementSelection(transaction);
  if (replacement && !transaction.changes.empty) {
    const bounds = replacementBounds(transaction);
    if (replacement.redo) return EditorSelection.single(bounds.newTo);
    const from = bounds.newFrom + replacement.fromOffset;
    return replacement.reverse
      ? EditorSelection.single(bounds.newTo, from)
      : EditorSelection.single(from, bounds.newTo);
  }
  return null;
}

// Structural commands retain their explicit source selection; ordinary range
// input retains its original selection and the end of the grouped replacement.
export const historySelectionExtension = invertedEffects.of((transaction) => {
  if (transaction.effects.some((effect) => effect.is(setHistorySelection)))
    return [setHistorySelection.of(transaction.startState.selection)];
  const replacement = replacementSelection(transaction);
  if (replacement)
    return [replacementHistory.of({ ...replacement, redo: !replacement.redo })];
  const before = transaction.startState.selection;
  const after = transaction.newSelection;
  if (
    !transaction.docChanged ||
    !transaction.isUserEvent("input") ||
    before.ranges.length !== 1 ||
    before.main.empty ||
    after.ranges.length !== 1 ||
    !after.main.empty
  )
    return [];
  const bounds = replacementBounds(transaction);
  return before.main.to === bounds.to && after.main.head === bounds.newTo
    ? [
        replacementHistory.of({
          redo: false,
          reverse: before.main.anchor > before.main.head,
          fromOffset: before.main.from - bounds.from,
        }),
      ]
    : [];
});
