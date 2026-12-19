import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { isWikiSourcePointerEvent } from "../../interaction/wikiSourcePointer";
import { listBodyRowAt, listContext } from "./context";
import { listNavigationComposing } from "./navigation";

function listPointerRow(view: EditorView, event: MouseEvent) {
  const hit = view.contentDOM.ownerDocument!.elementFromPoint(
    event.clientX,
    event.clientY,
  );
  const line = hit?.closest(".cm-line");
  if (
    line?.parentElement !== view.contentDOM ||
    !line.classList.contains("paraflow-list-row") ||
    hit?.closest("button, input, [draggable=true]")
  )
    return null;
  const context = listContext(view.state);
  return context && listBodyRowAt(context, view.posAtDOM(line));
}

function pointerCaret(
  view: EditorView,
  event: MouseEvent,
  row = listPointerRow(view, event),
) {
  const point = { x: event.clientX, y: event.clientY };
  let hit = view.posAndSideAtCoords(point, false);
  if (!row) return hit;
  const { from, to } = row.body;
  if (hit.pos < row.line.from || hit.pos > row.line.to) {
    // The visible line owns its padding. Reuse the pointer's X on its nearest
    // visual row when CM's coordinate lookup assigns the point to a neighbor.
    const edge =
      hit.pos < row.line.from
        ? view.coordsAtPos(from, 1)
        : view.coordsAtPos(to, -1);
    if (edge)
      hit = view.posAndSideAtCoords(
        { x: point.x, y: (edge.top + edge.bottom) / 2 },
        false,
      );
  }
  if (hit.pos <= from) return { pos: from, assoc: 1 };
  if (hit.pos > to) return { pos: to, assoc: -1 };
  return hit;
}

export const listPointerSelection = EditorView.mouseSelectionStyle.of(
  (view, event) => {
    if (
      event.button !== 0 ||
      event.detail !== 1 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      isWikiSourcePointerEvent(event) ||
      view.composing ||
      view.compositionStarted ||
      listNavigationComposing(view.state)
    )
      return null;
    const row = listPointerRow(view, event);
    if (!row) return null;
    let start = pointerCaret(view, event, row);
    let selection = view.state.selection;
    return {
      get(current, extend) {
        const { pos, assoc } =
          current === event ? start : pointerCaret(view, current);
        return extend
          ? selection.replaceRange(selection.main.extend(pos, pos, assoc))
          : EditorSelection.create([
              EditorSelection.range(
                start.pos,
                pos,
                undefined,
                undefined,
                assoc,
              ),
            ]);
      },
      update(update) {
        if (!update.docChanged) return;
        start = { ...start, pos: update.changes.mapPos(start.pos) };
        selection = selection.map(update.changes);
      },
    };
  },
);
