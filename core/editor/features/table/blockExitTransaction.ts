import { isolateHistory } from "@codemirror/commands";
import {
  EditorSelection,
  Text,
  Transaction,
  type EditorState,
} from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { setHistorySelection } from "../../interaction/historySelection";
import type { TableBlockOwner } from "./blockOwner";
import { resolveTableBlock } from "./blockOwner";
import { tableBlockBodyExit, tableBlockExitInsertion } from "./bodyExit";
import { setTableExit, tableExit, type TableExit } from "./exitState";
import { tableContext } from "./context";
import { htmlTableContext, htmlTableResources } from "./htmlContext";
import { setHtmlTableFocus, setHtmlTableGridSelection } from "./htmlEffects";
import { htmlTableFocus, htmlTableGridSelection } from "./htmlState";
import {
  setTableFocus,
  setTableGridSelection,
  tableFocus,
  tableGridSelection,
} from "./state";
import { dispatchTableTransaction, sameTableChanges } from "./transaction";

function currentOwner(state: EditorState, owner: TableBlockOwner): boolean {
  if (owner.kind === "markdown") {
    const model = tableContext(state);
    return (
      model === owner.target.model &&
      model.source === state.doc &&
      model.tables[owner.target.table]?.editable === true &&
      model.tables[owner.target.table].syntax === owner.syntax
    );
  }
  const context = htmlTableContext(state);
  const entry = context?.tables[owner.target.table];
  return (
    context === owner.target.context &&
    context.source === state.doc &&
    context.resources === state.facet(htmlTableResources) &&
    entry?.kind === "table" &&
    entry.table.syntax === owner.syntax
  );
}

function cellStateCleared(state: EditorState): boolean {
  return (
    tableFocus(state) === null &&
    tableGridSelection(state) === null &&
    htmlTableFocus(state) === null &&
    htmlTableGridSelection(state) === null
  );
}

export function selectTableBlockExit(
  view: EditorView,
  owner: TableBlockOwner,
  direction: -1 | 1,
  x?: number,
): "body" | "virtual" | null {
  if (view.composing || !currentOwner(view.state, owner)) return null;
  const before = view.state;
  const exit = tableBlockBodyExit(view.state, owner, direction);
  if (!exit) return null;
  let position =
    exit.kind === "body"
      ? exit.position
      : view.state.doc.lineAt(owner.syntax[direction < 0 ? "from" : "to"])[
          direction < 0 ? "from" : "to"
        ];
  if (exit.kind === "body" && x !== undefined) {
    const edge = view.coordsAtPos(position);
    if (edge) {
      const hit = view.posAtCoords({ x, y: (edge.top + edge.bottom) / 2 });
      if (
        hit !== null &&
        view.state.doc.lineAt(hit).number ===
          view.state.doc.lineAt(position).number
      )
        position =
          direction > 0
            ? Math.max(exit.position, hit)
            : Math.min(exit.position, hit);
    }
  }
  const selection = EditorSelection.create([
    EditorSelection.cursor(position, direction),
  ]);
  const expectedExit =
    exit.kind === "virtual"
      ? { tableFrom: owner.syntax.from, direction }
      : null;
  const effects = [
    setTableFocus.of(null),
    setTableGridSelection.of(null),
    setHtmlTableFocus.of(null),
    setHtmlTableGridSelection.of(null),
    setTableExit.of(expectedExit),
  ];
  const changes = before.changes([]);
  const transaction = before.update({
    selection,
    effects,
    annotations: [
      Transaction.userEvent.of("select"),
      Transaction.addToHistory.of(false),
    ],
    scrollIntoView: true,
  });
  if (
    !sameTableChanges(transaction.changes, changes) ||
    transaction.newDoc !== before.doc ||
    transaction.state.doc !== before.doc ||
    !transaction.newSelection.eq(selection, true) ||
    transaction.annotation(Transaction.userEvent) !== "select" ||
    transaction.annotation(Transaction.addToHistory) !== false ||
    transaction.annotation(isolateHistory) !== undefined ||
    tableContext(transaction.state) !== tableContext(before) ||
    htmlTableContext(transaction.state) !== htmlTableContext(before) ||
    transaction.state.facet(htmlTableResources) !==
      before.facet(htmlTableResources) ||
    effects.some((effect) => !transaction.effects.includes(effect)) ||
    tableExit(transaction.state) !== expectedExit ||
    !cellStateCleared(transaction.state)
  )
    return null;
  return dispatchTableTransaction(view, transaction) ? exit.kind : null;
}

export function insertTableBlockExit(
  view: EditorView,
  exit: TableExit,
  text: string,
  userEvent: "input.type" | "input.paste" | "input.compose",
): boolean {
  if (
    tableExit(view.state) !== exit ||
    view.state.readOnly ||
    view.composing ||
    !text
  )
    return false;
  const owner = resolveTableBlock(view.state, exit.tableFrom);
  if (
    !owner ||
    tableBlockBodyExit(view.state, owner, exit.direction)?.kind !== "virtual"
  )
    return false;
  if (!currentOwner(view.state, owner)) return false;
  const before = view.state;
  const { caret, ...plan } = tableBlockExitInsertion(
    before,
    owner,
    exit.direction,
    text,
  );
  const changes = before.changes({
    ...plan,
    insert: Text.of(plan.insert.split("\n")),
  });
  const selection = EditorSelection.single(caret);
  const effects = [
    setTableFocus.of(null),
    setTableGridSelection.of(null),
    setHtmlTableFocus.of(null),
    setHtmlTableGridSelection.of(null),
    setTableExit.of(null),
    setHistorySelection.of(selection),
  ];
  const transaction = before.update({
    changes,
    selection,
    effects,
    annotations: [
      Transaction.userEvent.of(userEvent),
      Transaction.addToHistory.of(true),
      isolateHistory.of("full"),
    ],
    scrollIntoView: true,
  });
  const markdown = tableContext(transaction.state),
    html = htmlTableContext(transaction.state);
  if (
    !sameTableChanges(transaction.changes, changes) ||
    !transaction.newDoc.eq(changes.apply(before.doc)) ||
    transaction.state.doc !== transaction.newDoc ||
    !transaction.newSelection.eq(selection, true) ||
    transaction.annotation(Transaction.userEvent) !== userEvent ||
    transaction.annotation(Transaction.addToHistory) !== true ||
    transaction.annotation(isolateHistory) !== "full" ||
    (tableContext(before) !== null &&
      markdown?.source !== transaction.newDoc) ||
    (htmlTableContext(before) !== null &&
      html?.source !== transaction.newDoc) ||
    html?.resources !== htmlTableContext(before)?.resources ||
    transaction.state.facet(htmlTableResources) !==
      before.facet(htmlTableResources) ||
    effects.some((effect) => !transaction.effects.includes(effect)) ||
    tableExit(transaction.state) !== null ||
    !cellStateCleared(transaction.state)
  )
    return false;
  return dispatchTableTransaction(view, transaction);
}
