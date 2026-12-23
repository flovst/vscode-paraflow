import type { EditorView } from "@codemirror/view";
import { isolateHistory } from "@codemirror/commands";
import { language } from "@codemirror/language";
import { Text, Transaction, type EditorState } from "@codemirror/state";
import {
  planHtmlTableToMarkdown,
  planMarkdownTableToHtml,
  planMarkdownTableVerticalAlignment,
  type TableConversionPlan,
  type TableConversionLoss,
} from "./conversion";
import {
  runHtmlTableColumnAlignment,
  type HtmlTableTarget,
} from "./htmlTransaction";
import type { TableVerticalAlignment } from "./htmlFormat";
import {
  dispatchTableTransaction,
  sameTableChanges,
  type TableTarget,
} from "./transaction";
import { tableContext } from "./context";
import { htmlTableContext, type HtmlTableContext } from "./htmlContext";
import { setHtmlTableFocus, setHtmlTableGridSelection } from "./htmlEffects";
import {
  htmlTableFocus,
  htmlTableFocusSelection,
  htmlTableGridSelection,
} from "./htmlState";
import {
  setTableFocus,
  tableFocus,
  tableFocusSelection,
  tableGridBounds,
  tableGridSelection,
  type TableGridSelection,
} from "./state";
import { conversionSelection } from "./conversionView";
import { tableExit } from "./exitState";
import type { ResourceContext } from "../../../preview/resourceResolver";

export type TableConversionTarget =
  | { kind: "markdown"; target: TableTarget }
  | { kind: "html"; target: HtmlTableTarget };

function matchingHtmlTable(
  context: HtmlTableContext,
  from: number,
  to: number,
) {
  const entry = context.tables.find(
    (entry) => entry.table.syntax.from === from && entry.table.syntax.to === to,
  );
  if (entry?.kind !== "table") return null;
  // An HTML block can otherwise absorb adjacent Markdown without swallowing the table tags.
  let block = context.tree.resolve(from, 1);
  while (block.parent && block.name !== "HTMLBlock") block = block.parent;
  return block.name === "HTMLBlock" && block.from === from && block.to === to
    ? entry
    : null;
}

function destinationPlan(
  state: EditorState,
  kind: TableConversionTarget["kind"],
  from: number,
  to: number,
  resources: ResourceContext,
): TableConversionPlan | null {
  const context = htmlTableContext(state),
    parser = state.facet(language)?.parser;
  const model = tableContext(state);
  if (
    !parser ||
    context?.source !== state.doc ||
    context.resources !== resources ||
    model?.source !== state.doc
  )
    return null;
  if (kind === "html") {
    const entry = matchingHtmlTable(context, from, to);
    return entry && planHtmlTableToMarkdown(entry.content, resources, parser);
  }
  const index = model.tables.findIndex(
    (owner) =>
      owner.syntax.from === from && owner.syntax.to === to && owner.editable,
  );
  return index === -1
    ? null
    : planMarkdownTableToHtml(model, context.tree, index, resources, parser);
}

function previewSource(
  plan: Extract<TableConversionPlan, { kind: "change" }>,
): string {
  const table = plan.preview.grid.table;
  return table.source.sliceString(table.syntax.from, table.syntax.to);
}

type TableConversionResult =
  | { kind: "applied" | "unavailable" }
  | { kind: "rejected"; reason: string };

export function previewTableConversion(
  view: EditorView,
  target: TableConversionTarget,
  force = false,
): TableConversionPlan | { kind: "unavailable" } {
  const state = view.state;
  const parser = state.facet(language)?.parser;
  const context = htmlTableContext(state);
  if (
    state.readOnly ||
    view.composing ||
    !parser ||
    !context ||
    context.source !== state.doc ||
    tableGridSelection(state) ||
    htmlTableGridSelection(state)
  )
    return { kind: "unavailable" };
  if (target.kind === "markdown") {
    const { model, table } = target.target;
    const owner = model.tables[table];
    if (
      tableContext(state) !== model ||
      model.source !== state.doc ||
      !owner?.editable ||
      tableFocus(state)?.tableFrom !== owner.syntax.from ||
      htmlTableFocus(state)
    )
      return { kind: "unavailable" };
    return planMarkdownTableToHtml(
      model,
      context.tree,
      table,
      context.resources,
      parser,
    );
  }
  const entry = target.target.context.tables[target.target.table];
  if (
    target.target.context !== context ||
    entry?.kind !== "table" ||
    htmlTableFocus(state)?.tableFrom !== entry.table.syntax.from ||
    tableFocus(state)
  )
    return { kind: "unavailable" };
  return planHtmlTableToMarkdown(entry.content, context.resources, parser, force);
}

export function runTableConversion(
  view: EditorView,
  target: TableConversionTarget,
): TableConversionResult | {
  kind: "confirmation";
  losses: TableConversionLoss[];
  confirm(): TableConversionResult;
} {
  const plan = previewTableConversion(view, target);
  if (plan.kind === "change") return applyConversion(view, target.kind, plan);
  if (target.kind !== "html" || plan.kind !== "rejected") return plan;
  const preview = previewTableConversion(view, target, true);
  if (preview.kind !== "change" || !preview.losses?.length) return plan;
  const before = view.state, focus = htmlTableFocus(before);
  return {
    kind: "confirmation",
    losses: preview.losses,
    confirm() {
      const state = view.state;
      if (view.composing || state.readOnly || state.doc !== before.doc ||
          state.facet(language) !== before.facet(language) ||
          htmlTableContext(state) !== target.target.context || htmlTableFocus(state) !== focus ||
          htmlTableGridSelection(state) || tableGridSelection(state))
        return { kind: "unavailable" };
      return applyConversion(view, "html", preview);
    },
  };
}

export function runTableVerticalAlignment(
  view: EditorView,
  target: TableConversionTarget,
  value: TableVerticalAlignment,
): TableConversionResult | { kind: "noop" } {
  if (target.kind === "html") {
    return runHtmlTableColumnAlignment(view, target.target, {
      property: "vertical-align",
      value,
    });
  }
  const state = view.state;
  const parser = state.facet(language)?.parser;
  const context = htmlTableContext(state);
  const { model, table } = target.target;
  const owner = model.tables[table];
  const focus = tableFocus(state);
  const range = tableGridSelection(state);
  if (
    state.readOnly ||
    view.composing ||
    !parser ||
    context?.source !== state.doc ||
    tableContext(state) !== model ||
    model.source !== state.doc ||
    !owner?.editable ||
    focus?.tableFrom !== owner.syntax.from ||
    (range && range.tableFrom !== owner.syntax.from) ||
    htmlTableFocus(state) ||
    htmlTableGridSelection(state)
  )
    return { kind: "unavailable" };
  const bounds = tableGridBounds(state);
  const plan = planMarkdownTableVerticalAlignment(
    model,
    context.tree,
    table,
    context.resources,
    parser,
    {
      first: bounds?.left ?? focus.column,
      last: bounds?.right ?? focus.column,
    },
    value,
  );
  return plan.kind === "change"
    ? applyConversion(view, "markdown", plan, { range })
    : plan;
}

function applyConversion(
  view: EditorView,
  sourceKind: TableConversionTarget["kind"],
  plan: Extract<TableConversionPlan, { kind: "change" }>,
  alignment?: { range: TableGridSelection | null },
): TableConversionResult {
  const before = view.state;
  const previous = (sourceKind === "markdown" ? tableFocus : htmlTableFocus)(
    before,
  )!;
  const event = alignment
    ? "input.table.convert.vertical-align"
    : "input.table.convert";
  const changes = before.changes({
    ...plan.change,
    insert: Text.of(plan.change.insert.split("\n")),
  });
  const candidate = before.update({ changes, filter: false });
  const resources = htmlTableContext(before)!.resources;
  const kind = sourceKind === "markdown" ? "html" : "markdown";
  const end = plan.change.from + plan.change.insert.length;
  const expectedDoc = changes.apply(before.doc);
  if (
    !sameTableChanges(candidate.changes, changes) ||
    !candidate.newDoc.eq(expectedDoc)
  )
    return { kind: "unavailable" };
  if (alignment) {
    const context = htmlTableContext(candidate.state);
    if (context?.resources !== resources) return { kind: "unavailable" };
    if (!matchingHtmlTable(context, plan.change.from, end))
      return {
        kind: "rejected",
        reason:
          "The converted HTML table would change its container or absorb adjacent Markdown.",
      };
  }
  const mapped = conversionSelection(view, candidate.state, previous, kind === "html", !!plan.headerAdded);
  if (!mapped) return { kind: "unavailable" };
  const { focus, selection } = mapped;
  const effect = (kind === "html" ? setHtmlTableFocus : setTableFocus).of(focus);
  const range = alignment?.range ?? null;
  const effects = range ? [effect, setHtmlTableGridSelection.of(range)] : [effect];
  const transaction = before.update({
    changes,
    effects,
    selection,
    annotations: [Transaction.userEvent.of(event), isolateHistory.of("full")],
  });
  const after = transaction.state;
  const actual = (kind === "html" ? htmlTableFocus : tableFocus)(after);
  const matchesFocus = (value: typeof actual) =>
    value?.tableFrom === plan.change.from &&
    value.row === focus.row &&
    value.column === focus.column &&
    value.anchor === focus.anchor &&
    value.head === focus.head;
  if (
    !sameTableChanges(transaction.changes, changes) ||
    !transaction.newDoc.eq(expectedDoc) ||
    transaction.effects.length !== effects.length ||
    effects.some((effect, index) => transaction.effects[index] !== effect) ||
    !matchesFocus(effect.value) ||
    transaction.annotation(Transaction.userEvent) !== event ||
    transaction.annotation(isolateHistory) !== "full" ||
    transaction.annotation(Transaction.addToHistory) === false ||
    !transaction.newSelection.eq(selection, true) ||
    transaction.reconfigured ||
    after.facet(language) !== before.facet(language) ||
    !matchesFocus(actual) ||
    (kind === "html" ? tableFocus : htmlTableFocus)(after) ||
    tableGridSelection(after) ||
    htmlTableGridSelection(after) !== range ||
    tableExit(after)
  )
    return { kind: "unavailable" };
  const logicalSelection = (
    kind === "html" ? htmlTableFocusSelection : tableFocusSelection
  )(after);
  if (!logicalSelection || !transaction.newSelection.eq(logicalSelection, true))
    return { kind: "unavailable" };
  if (alignment) {
    const context = htmlTableContext(after);
    if (
      context?.resources !== resources ||
      !matchingHtmlTable(context, plan.change.from, end)
    )
      return { kind: "unavailable" };
  } else {
    const checked = destinationPlan(
      after,
      kind,
      plan.change.from,
      end,
      resources,
    );
    if (
      checked?.kind !== "change" ||
      previewSource(checked) !== previewSource(plan)
    )
      return { kind: "unavailable" };
  }
  return {
    kind: dispatchTableTransaction(view, transaction)
      ? "applied"
      : "unavailable",
  };
}
