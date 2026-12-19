import { isolateHistory } from "@codemirror/commands";
import {
  ChangeSet,
  EditorSelection,
  EditorState,
  Prec,
  StateEffect,
  StateField,
  Transaction,
  type Extension,
  type TransactionSpec,
} from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  createExactPasteExtension,
  ownsEditorInputTarget,
} from "../../interaction/exactPaste";
import { runListReplace } from ".";
import { serializeListSelection } from "./clipboard";
import { mapListSelection } from "./bodyEdit";
import { listBodyRowAt, listContext } from "./context";
import { listBodyNeedsDelimiter } from "./editPlan";

const setCompositionDelimiter = StateEffect.define<number | null>();
const compositionDelimiter = StateField.define<number | null>({
  create: () => null,
  update(value, transaction) {
    for (const effect of transaction.effects)
      if (effect.is(setCompositionDelimiter)) return effect.value;
    if (
      transaction.reconfigured ||
      transaction.isUserEvent("input.type.compose.start") ||
      (transaction.docChanged && !transaction.isUserEvent("input.type.compose"))
    )
      return null;
    return value === null ? null : transaction.changes.mapPos(value, -1);
  },
});

function preservePaddedMarkerComposition(
  transaction: Transaction,
): Transaction | readonly TransactionSpec[] {
  if (!transaction.docChanged || !transaction.isUserEvent("input.type.compose"))
    return transaction;
  const state = transaction.startState;
  const before = state.selection.main;
  if (state.readOnly || state.selection.ranges.length !== 1) return transaction;
  const retained = transaction.isUserEvent("input.type.compose.start")
    ? null
    : state.field(compositionDelimiter);
  const context = listContext(state);
  if (!context) return transaction;
  const row = listBodyRowAt(context, before.head);
  if (row?.kind !== "marker") return transaction;
  let editsBody = true;
  transaction.changes.iterChanges((from, to, _from, _to, insert) => {
    if (from < row.body.from || to > row.body.to || insert.lines !== 1)
      editsBody = false;
  });
  if (!editsBody) return transaction;
  const position = transaction.changes.mapPos(row.body.from, -1);
  const line = transaction.newDoc.lineAt(position);
  const body = transaction.newDoc.sliceString(position, line.to);
  const original = state.sliceDoc(row.body.from, row.body.to);
  const delimiter = context.model.items[row.item].prefix.delimiter;
  // Change the Markdown escape together with the native DOM input, including
  // when Gecko removes canceled preedit. The IME still owns the body text.
  const change =
    delimiter && retained === delimiter.from && /^ *$/.test(body)
      ? { from: retained, to: retained + 1, insert: "" }
      : retained === null &&
          before.empty &&
          /^ +$/.test(original) &&
          !/^ *$/.test(body) &&
          listBodyNeedsDelimiter(body) &&
          !delimiter
        ? { from: position, to: position, insert: "\u200b" }
        : null;
  if (!change) return transaction;
  const changes = ChangeSet.of(change, transaction.newDoc.length);
  return [
    transaction,
    {
      changes,
      selection: transaction.newSelection.map(changes, 1),
      effects: setCompositionDelimiter.of(change.insert ? position : null),
      sequential: true,
    },
  ];
}

export function createStructuredListInputExtension(
  onError: (error: unknown) => void,
): Extension {
  const clipboard = (event: ClipboardEvent, view: EditorView, cut: boolean) => {
    if (!ownsEditorInputTarget(view, event.target)) return false;
    const selection = view.state.selection.main;
    const context = listContext(view.state);
    if (!context || selection.empty || view.state.selection.ranges.length !== 1)
      return false;
    if (
      !context.model.items.some(
        (item) =>
          item.owned.from < selection.to && selection.from < item.owned.to,
      )
    )
      return false;
    event.preventDefault();
    const mapped = mapListSelection(context.model, selection);
    if (mapped.anchor === mapped.head) return true;
    try {
      if (!event.clipboardData)
        throw new Error("Copy not applied: clipboard data is unavailable.");
      event.clipboardData.setData(
        "text/plain",
        serializeListSelection(context.model, mapped),
      );
    } catch (error) {
      onError(error);
      return true;
    }
    if (
      !cut ||
      view.state.readOnly ||
      view.composing ||
      view.compositionStarted
    )
      return true;
    if (!runListReplace(view, "", "delete.cut")) {
      // A cross-owner selection belongs to the common exact source operation.
      view.dispatch({
        changes: {
          from: Math.min(mapped.anchor, mapped.head),
          to: Math.max(mapped.anchor, mapped.head),
        },
        selection: { anchor: Math.min(mapped.anchor, mapped.head) },
        userEvent: "delete.cut",
        annotations: isolateHistory.of("full"),
        scrollIntoView: true,
      });
    }
    return true;
  };
  return [
    compositionDelimiter,
    EditorState.transactionFilter.of(preservePaddedMarkerComposition),
    createExactPasteExtension(
      onError,
      (view, text) => runListReplace(view, text, "input.paste"),
      undefined,
      "live",
    ),
    Prec.highest(
      EditorView.inputHandler.of((view, from, to, text) =>
        runListReplace(
          view,
          text,
          "input.type",
          EditorSelection.range(from, to),
        ),
      ),
    ),
    Prec.highest(
      EditorView.domEventHandlers({
        copy: (event, view) => clipboard(event as ClipboardEvent, view, false),
        cut: (event, view) => clipboard(event as ClipboardEvent, view, true),
      }),
    ),
  ];
}
