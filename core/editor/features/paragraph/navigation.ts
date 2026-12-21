import { isolateHistory } from "@codemirror/commands";
import { syntaxTree } from "@codemirror/language";
import {
  EditorSelection,
  Transaction,
  type EditorState,
} from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

import { firstEndingAtOrAfter, paragraphRuns } from ".";
import { ordinaryNodeAt } from "../../markdownContext";
import { calloutHiddenRanges } from "../callout/folding";
import { normalizeHeadingCaret } from "../heading/projection";
import { normalizeMetadataCaret } from "../metadataPresentation";
import { normalizeListBodyCaret } from "../structuredList/context";

export type ParagraphNavigation =
  | "left"
  | "right"
  | "up"
  | "down"
  | "home"
  | "end";

function available(view: EditorView, extend = false): boolean {
  return (
    !view.composing &&
    !view.compositionStarted &&
    view.state.selection.ranges.length === 1 &&
    (extend || view.state.selection.main.empty)
  );
}

export function paragraphGapBoundary(
  state: EditorState,
  position: number,
  direction: -1 | 1,
): number {
  let boundary = position;
  if (direction < 0) {
    // Clicking the separator from below must not reveal a folded body.
    const hiddenCallout = calloutHiddenRanges(state).find(
      ({ from, to }) => from < position && position <= to,
    );
    if (hiddenCallout) boundary = hiddenCallout.from;
  }
  return normalizeListBodyCaret(
    state,
    normalizeHeadingCaret(
      state,
      normalizeMetadataCaret(state, boundary, direction),
      direction,
    ),
  );
}

export function runParagraphNavigation(
  view: EditorView,
  operation: ParagraphNavigation,
  extend = false,
): boolean {
  if (!available(view, extend)) return false;
  const selection = view.state.selection.main;
  const forward =
    operation === "right" || operation === "down" || operation === "end";
  const vertical = operation === "up" || operation === "down";
  const homeEnd = operation === "home" || operation === "end";
  const { head } = selection;
  if (!extend && !vertical && !homeEnd) {
    const line = view.state.doc.lineAt(head);
    if (line.from < head && head < line.to && ordinaryNodeAt(syntaxTree(view.state), head))
      return false;
  }
  const runs = paragraphRuns(view.state);
  if (!runs.length) return false;
  let target: number | undefined;
  const moved = vertical ? view.moveVertically(selection, forward) : undefined;
  // Horizontal movement can cross a hidden prefix at the adjacent boundary.
  // Vertical movement can also land inside a different folded separator.
  let adjacent = firstEndingAtOrAfter(runs, forward ? head + 1 : head);
  if (!forward && (adjacent === runs.length || runs[adjacent].from >= head)) adjacent--;
  const hit = moved ? firstEndingAtOrAfter(runs, moved.head) : adjacent;
  const candidates = hit === adjacent ? [adjacent] : forward ? [adjacent, hit] : [hit, adjacent];
  for (const index of candidates) {
    const run = runs[index];
    if (!run) continue;
    const gap = run.gaps.find((range) =>
      moved && range.from < moved.head && moved.head < range.to
        ? forward
          ? selection.head <= range.from
          : range.to <= selection.head
        : homeEnd
          ? range.from < selection.head && selection.head < range.to
          : forward
            ? paragraphGapBoundary(view.state, range.from, -1) <=
                selection.head && selection.head < range.to
            : range.from < selection.head &&
              selection.head <= paragraphGapBoundary(view.state, range.to, 1),
    );
    if (!gap) continue;
    if (
      vertical &&
      moved &&
      (forward ? moved.head <= gap.from : moved.head >= gap.to)
    )
      continue;
    target = forward ? gap.to : gap.from;
    break;
  }
  if (target === undefined) return false;
  target = paragraphGapBoundary(view.state, target, forward ? 1 : -1);
  const assoc = forward ? 1 : -1;
  const goal =
    moved?.goalColumn ?? (vertical ? selection.goalColumn : undefined);
  const line = view.state.doc.lineAt(target);
  let position = target;
  if (moved && moved.head >= line.from && moved.head <= line.to) {
    position = moved.head;
  } else if (moved && goal !== undefined && line.length > 0) {
    // A folded gap can be the first browser hit. Resolve the column on the
    // adjacent visible row using the same horizontal goal.
    const edge = view.coordsAtPos(target, assoc);
    if (edge) {
      const hit = view.posAtCoords({
        x: view.contentDOM.getBoundingClientRect().left + goal,
        y: (edge.top + edge.bottom) / 2,
      });
      if (hit !== null && hit >= line.from && hit <= line.to)
        position = forward ? Math.max(target, hit) : Math.min(target, hit);
    }
  }
  const next = EditorSelection.cursor(
    paragraphGapBoundary(view.state, position, assoc),
    assoc,
    moved?.bidiLevel ?? undefined,
    goal,
  );
  view.dispatch({
    selection: EditorSelection.create([extend
      ? EditorSelection.range(selection.anchor, next.head, next.goalColumn,
          next.bidiLevel ?? undefined, next.assoc)
      : next]),
    scrollIntoView: true,
    userEvent: "select",
  });
  return true;
}

export function runParagraphDelete(
  view: EditorView,
  operation: "backspace" | "delete",
): boolean {
  if (!available(view) || view.state.readOnly) return false;
  const position = view.state.selection.main.head;
  const selection = view.state.selection.main;
  const backwards = operation === "backspace";
  if (view.state.doc.lineAt(position).length) return false;
  const runs = paragraphRuns(view.state);
  const run = runs[firstEndingAtOrAfter(runs, position)];
  if (run?.editableAnchors.includes(position)) {
    const gap = run.gaps.find((range) =>
      backwards ? range.to === position : range.from === position,
    );
    if (!gap) return false;
    const changes = view.state.changes({ from: gap.from, to: gap.to });
    const head = changes.mapPos(
      normalizeHeadingCaret(view.state, gap.from, -1),
      1,
    );
    view.dispatch({
      changes,
      selection: EditorSelection.create([
        EditorSelection.cursor(
          head,
          1,
          selection.bidiLevel ?? undefined,
          selection.goalColumn,
        ),
      ]),
      annotations: [
        Transaction.userEvent.of(
          backwards ? "delete.backward" : "delete.forward",
        ),
        isolateHistory.of("full"),
      ],
      scrollIntoView: true,
    });
    return true;
  }
  return false;
}
