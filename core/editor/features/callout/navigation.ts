import {
  EditorSelection,
  Facet,
  Prec,
  Transaction,
  type Extension,
} from "@codemirror/state";
import { keymap, type EditorView } from "@codemirror/view";
import { calloutContext } from "./context";
import {
  adjacentCalloutBoundary,
  calloutBoundaryIsEdge,
  calloutBoundaryTarget,
  calloutBoundaryVisible,
} from "./boundaries";
import { calloutFolded, calloutFoldRange } from "./folding";
import { listNavigationComposing } from "../structuredList/navigation";
import { quoteComposing, quoteLiveEnabled } from "../quote/draft";

const foldNavigationEnabled = Facet.define<boolean, boolean>({
  combine: (values) => values.some(Boolean),
});

export function runCalloutFoldNavigation(
  view: EditorView,
  operation: "left" | "right" | "up" | "down",
  extend = false,
): boolean {
  const state = view.state;
  if (
    view.composing ||
    view.compositionStarted ||
    listNavigationComposing(state) ||
    (state.facet(quoteLiveEnabled) && quoteComposing(state)) ||
    state.selection.ranges.length !== 1 ||
    (!extend && !state.selection.main.empty)
  )
    return false;
  if (!state.facet(foldNavigationEnabled)) return false;
  const index = calloutContext(state);
  if (!index) return false;
  const range = state.selection.main;
  const forward = operation === "right" || operation === "down";
  const direction = forward ? 1 : -1;
  const vertical = operation === "up" || operation === "down";
  const moved = vertical
    ? view.moveVertically(range, forward)
    : view.moveByChar(range, forward);
  const nextHeader = !vertical && forward && range.head === state.doc.lineAt(range.head).to
    ? index.callouts.find(owner => owner.header && owner.headerLine.from > range.head)
    : undefined;
  for (const owner of index.callouts) {
    const header = owner.header;
    if (!header) continue;
    const title = header.title;
    let interval;
    let normalizeBlockEdge = false;
    if (
      vertical &&
      owner.headerLine.from <= moved.head &&
      moved.head < title.from &&
      (range.head < owner.headerLine.from || range.head >= title.from)
    ) {
      if (!calloutBoundaryVisible(state, header.syntax.from)) continue;
      interval = { from: title.from, to: title.from };
    } else if (!vertical && !forward && range.head === title.from) {
      const previous = adjacentCalloutBoundary(state, header.syntax.from, -1);
      if (previous === null) continue;
      // For a projected block let its own filter map the source edge to a
      // visible caret, instead of stepping into the hidden [!type] prefix.
      normalizeBlockEdge = previous?.editable === null;
      interval = previous?.editable ?? previous?.span ?? title;
    } else if (owner === nextHeader &&
               calloutBoundaryTarget(state, header.syntax.from, -1)?.to === range.head) {
      interval = title;
    } else if (
      !calloutFoldRange(owner) ||
      !calloutFolded(state, header.syntax.from) ||
      !calloutBoundaryVisible(state, header.syntax.from)
    ) {
      continue;
    } else if (title.from <= range.head && range.head <= title.to) {
      const boundary = forward ? title.to : title.from;
      const stoppedAtEdge =
        range.head === boundary &&
        moved.head === boundary &&
        calloutBoundaryIsEdge(state, header.syntax.from, direction);
      if (
        !stoppedAtEdge &&
        (forward
          ? moved.head <= title.to && (vertical || range.head !== title.to)
          : moved.head >= title.from)
      )
        continue;
      interval = calloutBoundaryTarget(state, header.syntax.from, direction);
      if (!interval) {
        if (!calloutBoundaryIsEdge(state, header.syntax.from, direction))
          return false;
        interval = title;
      }
    } else {
      const adjacent = calloutBoundaryTarget(
        state,
        header.syntax.from,
        -direction as -1 | 1,
      );
      if (
        !adjacent ||
        range.head < adjacent.from ||
        range.head > adjacent.to ||
        (forward ? moved.head <= adjacent.to : moved.head >= adjacent.from)
      )
        continue;
      interval = title;
    }
    const endpoint = forward ? interval.from : interval.to;
    const head =
      vertical && interval.from <= moved.head && moved.head <= interval.to
        ? moved.head
        : endpoint;
    // A real document edge keeps the caret at the visible title boundary.
    const atEdge =
      interval === title && title.from <= range.head && range.head <= title.to;
    const position = atEdge ? (forward ? title.to : title.from) : head;
    const assoc = position === title.from ? 1 : moved.assoc;
    const next = extend
      ? EditorSelection.range(
          range.anchor,
          position,
          moved.goalColumn ?? range.goalColumn,
          moved.bidiLevel ?? undefined,
          assoc,
        )
      : EditorSelection.cursor(
          position,
          assoc,
          moved.bidiLevel ?? undefined,
          moved.goalColumn ?? range.goalColumn,
        );
    const selection = EditorSelection.create([next]);
    const tr = state.update({
      selection,
      annotations: Transaction.addToHistory.of(false),
      userEvent: "select",
      scrollIntoView: true,
    });
    if (
      tr.docChanged ||
      (!normalizeBlockEdge && !tr.newSelection.eq(selection, true)) ||
      tr.annotation(Transaction.addToHistory) !== false ||
      !tr.isUserEvent("select")
    )
      return false;
    view.dispatch(tr);
    return (
      view.state.doc.eq(state.doc) && view.state.selection.eq(tr.newSelection, true)
    );
  }
  return false;
}

export function runCalloutTitleBoundary(
  view: EditorView,
  edge: "start" | "end",
  extend: boolean,
): boolean {
  if (
    view.state.readOnly ||
    view.composing ||
    view.compositionStarted ||
    view.state.selection.ranges.length !== 1
  )
    return false;
  const range = view.state.selection.main;
  const index = calloutContext(view.state);
  const header = index?.callouts.find(
    ({ header }) =>
      header && header.title.from <= range.from && range.to <= header.title.to,
  )?.header;
  if (!header) return false;
  const position = edge === "start" ? header.title.from : header.title.to;
  view.dispatch({
    selection: EditorSelection.single(
      extend ? range.anchor : position,
      position,
    ),
    scrollIntoView: true,
  });
  return true;
}

export function createCalloutNavigationExtension(
  onError: (error: unknown) => void,
): Extension {
  const boundary =
    (edge: "start" | "end", extend: boolean) => (view: EditorView) => {
      try {
        return runCalloutTitleBoundary(view, edge, extend);
      } catch (error) {
        onError(error);
        return false;
      }
    };
  return [
    foldNavigationEnabled.of(true),
    Prec.highest(
      keymap.of([
        ...(["left", "right", "up", "down"] as const).map((operation) => ({
          key: `Arrow${operation[0].toUpperCase()}${operation.slice(1)}`,
          run: (view: EditorView) => {
            try {
              return runCalloutFoldNavigation(view, operation);
            } catch (error) {
              onError(error);
              return false;
            }
          },
          shift: (view: EditorView) => {
            try {
              return runCalloutFoldNavigation(view, operation, true);
            } catch (error) {
              onError(error);
              return false;
            }
          },
        })),
        {
          key: "Home",
          run: boundary("start", false),
          shift: boundary("start", true),
        },
        {
          key: "End",
          run: boundary("end", false),
          shift: boundary("end", true),
        },
      ]),
    ),
  ];
}
