import { invertedEffects } from "@codemirror/commands";
import {
  MapMode,
  StateEffect,
  StateField,
  type ChangeDesc,
  type EditorState,
} from "@codemirror/state";

// Empty list exits can serialize identically with zero, one or two authored gaps.
// Track only separators added by the command, including after typing into the row.
interface Exit {
  readonly lineFrom: number;
  readonly before?: number;
  readonly after?: number;
}

export const clearCreatedListBodies = StateEffect.define<null>();
export const registerListExit = StateEffect.define<number>({
  map: (from, changes) => changes.mapPos(from, -1, MapMode.TrackBefore) ?? undefined,
});

function mapExit(exit: Exit, changes: ChangeDesc): Exit | null {
  // The newline introducing the body must survive the change.
  const lineFrom = changes.mapPos(exit.lineFrom, -1, MapMode.TrackBefore);
  if (lineFrom === null) return null;
  const mapGap = (from: number | undefined) =>
    from === undefined ? undefined : changes.mapPos(from, 1, MapMode.TrackDel) ?? undefined;
  return { lineFrom, before: mapGap(exit.before), after: mapGap(exit.after) };
}

export const restoreListExits = StateEffect.define<readonly Exit[]>({
  map: (value, changes) => value.flatMap((exit) => mapExit(exit, changes) ?? []),
});

export const listExits = StateField.define<readonly Exit[]>({
  create: () => [],
  update(previous, tr) {
    const restored = tr.effects.filter((effect) => effect.is(restoreListExits)).at(-1);
    if (restored) return restored.value;
    if (tr.effects.some((effect) => effect.is(clearCreatedListBodies))) return [];
    if (!tr.docChanged) return previous;
    const added = tr.effects.find((effect) => effect.is(registerListExit));
    if (!previous.length && !added) return previous;
    const doc = tr.newDoc;
    const exits: Exit[] = [];
    for (const exit of previous) {
      const mapped = mapExit(exit, tr.changes);
      if (!mapped) continue;
      const line = doc.lineAt(mapped.lineFrom);
      const adjacent = (key: "before" | "after", side: number) => {
        const at = mapped[key];
        if (at === undefined) return;
        const gap = doc.lineAt(at);
        if (gap.number === line.number + side && gap.text === tr.startState.doc.lineAt(exit[key]!).text)
          return gap.from;
      };
      exits.push({
        lineFrom: line.from,
        before: adjacent("before", -1),
        after: adjacent("after", 1),
      });
    }
    if (added && added.value > 0) {
      const line = doc.lineAt(added.value);
      if (line.number === 1) return exits;
      const old = tr.startState.doc;
      const marker = old.lineAt(tr.startState.selection.main.head);
      const before = doc.line(line.number - 1).from;
      const after = line.number < doc.lines ? doc.line(line.number + 1).from : undefined;
      // Adjacent exits share the separator between them.
      exits.push({
        lineFrom: line.from,
        before: line.number > marker.number || exits.some((e) => e.after === before)
          ? before : undefined,
        after: doc.lines - line.number > old.lines - marker.number ||
          exits.some((e) => e.before === after) ? after : undefined,
      });
    }
    return exits;
  },
});

export const listExitHistory = invertedEffects.of((tr) => {
  if (!tr.docChanged) return [];
  const before = tr.startState.field(listExits);
  return before.length || tr.state.field(listExits).length ? [restoreListExits.of(before)] : [];
});

/** A second Backspace deletes the new row and its own separators only. */
export function exitDeletion(state: EditorState, lineFrom: number) {
  const exits = state.field(listExits, false);
  const exit = exits?.find((e) => e.lineFrom === lineFrom);
  if (!exits || !exit) return null;
  const { before, after } = exit;
  const first = before !== undefined && !exits.some((e) => e.after === before) ? before : lineFrom;
  const last = after !== undefined && !exits.some((e) => e.before === after) ? after : lineFrom;
  const to = state.doc.lineAt(last).to;
  if (first === 0 || !/^[ \t>\n]*$/.test(state.doc.sliceString(first, to))) return null;
  return { from: first - 1, to, insert: "" };
}
