import {
  StateField,
  type EditorState,
  type Extension,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import type {
  HtmlCellInputOptions,
  HtmlCellInputView,
} from "./htmlCellInputView";
import { htmlTableContext, type HtmlTableContext } from "./htmlContext";
import { htmlTableFocus, htmlTableGridSelection } from "./htmlState";
import { selectHtmlTableCell, type HtmlTableTarget } from "./htmlTransaction";
import { createHtmlTableView, type HtmlTableView } from "./htmlTableView";
import { createHtmlTableNavigation } from "./htmlNavigationView";
import { createHtmlTableSelectionView } from "./htmlGridSelectionView";
import { tableGridPresentation } from "./gridSelectionPresentation";
import { createHtmlTableRangeClipboard } from "./htmlClipboardView";
import { createHtmlTableEdgeDrag } from "./htmlEdgeDrag";
import {
  htmlTablePresentationEnabled,
  tableVisibleInContainers,
} from "./presentationState";
import { createContainerSource } from "../../containerSource";
import { containerPresentation } from "../../containerPresentation";
import { listContext } from "../structuredList/context";
import { listFoldAnchors } from "../structuredList/folding";
import { listMarkerFor } from "../structuredList/marker";
import { calloutFoldingChanged } from "../callout/folding";
import { editorSearchReveal } from "../../codeMirrorSearch";
import { calloutSourceIndex } from "../callout/sourceModel";
import { resolveTableBlock } from "./blockOwner";
import { selectTableBlockExit } from "./blockExitTransaction";
import { focusTableExit } from "./exitView";
import {
  createHtmlTableToolbar,
  type HtmlTableStructureCommands,
} from "./htmlToolbar";

export type HtmlTablePresentationOptions = HtmlCellInputOptions & {
  structure?: HtmlTableStructureCommands;
};

interface MountedTable {
  grid: HtmlTableView;
  navigation: { destroy(): void };
  selection: { refresh(): void; destroy(): void };
  clipboard: { destroy(): void };
  edgeDrag: ReturnType<typeof createHtmlTableEdgeDrag>;
  toolbar?: ReturnType<typeof createHtmlTableToolbar>;
  target: HtmlTableTarget;
  options: HtmlTablePresentationOptions;
  owner: Set<MountedTable>;
}
interface PresentationView {
  mounted: Set<MountedTable>;
  generation: number;
  pending: object | null;
  alive: boolean;
}
const mounted = new WeakMap<HTMLElement, MountedTable>();
const views = new WeakMap<EditorView, PresentationView>();

function destroyTable(dom: HTMLElement): void {
  const entry = mounted.get(dom)!;
  entry.edgeDrag.destroy();
  entry.toolbar?.destroy();
  entry.clipboard.destroy();
  entry.selection.destroy();
  entry.navigation.destroy();
  entry.grid.destroy();
  entry.owner.delete(entry);
  mounted.delete(dom);
}

class HtmlTableWidget extends WidgetType {
  constructor(
    readonly context: HtmlTableContext,
    readonly table: number,
    readonly readOnly: boolean,
    readonly options: HtmlTablePresentationOptions,
  ) {
    super();
  }
  eq(other: HtmlTableWidget): boolean {
    return (
      this.context === other.context &&
      this.table === other.table &&
      this.readOnly === other.readOnly &&
      this.options === other.options
    );
  }
  private decorate(
    block: HTMLElement,
    view: EditorView,
    target: HtmlTableTarget,
  ): void {
    const { table } = target.context.tables[target.table];
    const { state } = view;
    const { tree } = target.context;
    const line = state.doc.lineAt(table.syntax.from);
    let node = tree.resolve(table.syntax.from, 1);
    while (node.name !== "HTMLBlock") node = node.parent!;
    const path = createContainerSource(state.doc, tree).ancestors(node, line);
    const lists = listContext(state)?.model ?? null;
    const geometry = containerPresentation(
      lists,
      path,
      calloutSourceIndex(state.doc, tree),
      table.syntax.to,
    );
    block.style.cssText = `${geometry.style};${geometry.railStyle}`;
    block.querySelector(":scope > .paraflow-list-marker")?.remove();
    lists?.items.forEach((item, index) => {
      if (
        item.lineNumber === line.number &&
        path.some(
          (part) =>
            part.kind === "list" && part.syntax.from === item.syntax.from,
        )
      )
        block.append(listMarkerFor(state, index).toDOM(view));
    });
  }
  toDOM(view: EditorView): HTMLElement {
    const owner = views.get(view)!.mounted,
      target = { context: htmlTableContext(view.state)!, table: this.table },
      grid = createHtmlTableView(view, target, this.options);
    const entry: MountedTable = {
      grid,
      target,
      options: this.options,
      owner,
      navigation: createHtmlTableNavigation(
        view,
        grid,
        () => entry.target,
        (target, direction) => {
          const owner = resolveTableBlock(
            view.state,
            target.context.tables[target.table].table.syntax.from,
          );
          if (!owner) return;
          const result = selectTableBlockExit(view, owner, direction);
          if (result === "virtual") focusTableExit(view);
          else if (result === "body") view.focus();
        },
      ),
      selection: createHtmlTableSelectionView(
        view,
        grid,
        () => entry.target,
        this.options.onError,
      ),
      clipboard: createHtmlTableRangeClipboard(
        view,
        grid,
        () => entry.target,
        this.options.onError,
      ),
      edgeDrag: createHtmlTableEdgeDrag(
        view,
        grid,
        () => entry.target,
        this.options.onError,
      ),
    };
    owner.add(entry);
    const nested = target.context.tables[target.table].table.continuationPrefix;
    const dom = nested
      ? grid.dom.ownerDocument!.createElement("div")
      : grid.dom;
    if (nested) {
      dom.className = "paraflow-table-block";
      dom.contentEditable = "false";
      dom.append(grid.dom);
      this.decorate(dom, view, target);
    }
    mounted.set(dom, entry);
    if (this.options.structure) {
      entry.toolbar = createHtmlTableToolbar(
        view,
        grid,
        () => entry.target,
        this.options.structure,
        this.options.onError,
      );
    }
    entry.selection.refresh();
    return dom;
  }
  updateDOM(dom: HTMLElement, view: EditorView): boolean {
    const entry = mounted.get(dom)!;
    if (entry.options !== this.options) return false;
    const target = {
      context: htmlTableContext(view.state)!,
      table: this.table,
    };
    const nested = target.context.tables[target.table].table.continuationPrefix;
    if (!!nested !== (dom !== entry.grid.dom)) return false;
    entry.grid.refresh(target);
    if (nested) this.decorate(dom, view, target);
    // Navigation sees the new target only after its controllers accept it.
    entry.target = target;
    entry.edgeDrag.refresh();
    entry.selection.refresh();
    entry.toolbar?.refresh();
    return true;
  }
  ignoreEvent(): boolean {
    return true;
  }
  destroy(dom: HTMLElement): void {
    destroyTable(dom);
  }
}

export function createHtmlTablePresentationExtension(
  options: HtmlTablePresentationOptions,
): Extension {
  const lifecycle = ViewPlugin.define((view) => {
    const state: PresentationView = {
      mounted: new Set(),
      generation: 0,
      pending: null,
      alive: true,
    };
    views.set(view, state);
    const document = view.dom.ownerDocument!;
    const cancelFocus = () => {
      state.pending = null;
    };
    document.addEventListener("focusin", cancelFocus);
    return {
      update(update: ViewUpdate) {
        if (update.transactions.length) {
          state.generation++;
          state.pending = null;
        }
        // ViewPlugin runs before docView can refresh or replace old widgets.
        for (const entry of state.mounted) {
          entry.grid.update(update);
          entry.edgeDrag.refresh();
          entry.toolbar?.update(update);
          entry.selection.refresh();
        }
      },
      destroy() {
        state.alive = false;
        state.generation++;
        state.pending = null;
        document.removeEventListener("focusin", cancelFocus);
        views.delete(view);
      },
    };
  });
  const decorations = (state: EditorState): DecorationSet => {
    const context = htmlTableContext(state);
    if (!context) return Decoration.none;
    return Decoration.set(
      context.tables.flatMap((entry, index) =>
        entry.kind === "table" &&
        tableVisibleInContainers(state, entry.table.syntax)
          ? [
              Decoration.replace({
                block: true,
                widget: new HtmlTableWidget(
                  context,
                  index,
                  state.readOnly,
                  options,
                ),
              }).range(
                state.doc.lineAt(entry.table.syntax.from).from,
                state.doc.lineAt(entry.table.syntax.to).to,
              ),
            ]
          : [],
      ),
      true,
    );
  };
  const presentation = StateField.define<DecorationSet>({
    create: decorations,
    update: (value, tr) =>
      tr.startState.field(editorSearchReveal, false) !== tr.state.field(editorSearchReveal, false) ||
      htmlTableContext(tr.startState) !== htmlTableContext(tr.state) ||
      tr.startState.readOnly !== tr.state.readOnly ||
      (listContext(tr.startState) &&
        listContext(tr.state) &&
        listFoldAnchors(tr.startState) !== listFoldAnchors(tr.state)) ||
      calloutFoldingChanged(tr.startState, tr.state)
        ? decorations(tr.state)
        : value,
    provide: (field) => EditorView.decorations.from(field),
  });
  return [
    htmlTablePresentationEnabled.of(true),
    lifecycle,
    presentation,
    tableGridPresentation,
  ];
}
export function focusHtmlTable(
  view: EditorView,
  table: number,
  row: number,
  column: number,
  anchor: number,
  head: number,
): boolean {
  const owner = views.get(view),
    context = htmlTableContext(view.state);
  if (!owner?.alive || !context || context.tables[table]?.kind !== "table")
    return false;
  if (!selectHtmlTableCell(view, { context, table }, row, column, anchor, head))
    return false;
  return restoreHtmlTableFocus(view);
}

export function restoreHtmlTableFocus(view: EditorView): boolean {
  const owner = views.get(view),
    context = htmlTableContext(view.state),
    focus = htmlTableFocus(view.state),
    range = htmlTableGridSelection(view.state);
  if (!owner?.alive || !context || !focus) return false;
  const table = context.tables.findIndex(
    (entry) => entry.table.syntax.from === focus.tableFrom,
  );
  view.dispatch({
    effects: EditorView.scrollIntoView(context.tables[table].table.syntax.from),
  });
  const apply = (entry: MountedTable) => {
    if (range) {
      entry.grid.dom.focus({ preventScroll: true });
      view.dom.ownerDocument!.getSelection()?.removeAllRanges();
    } else entry.grid.focus(focus.row, focus.column, focus.anchor, focus.head);
  };
  const entry = [...owner.mounted].find(
    (entry) => entry.target.context === context && entry.target.table === table,
  );
  if (entry) {
    apply(entry);
    return true;
  }

  const request = {},
    generation = owner.generation,
    doc = view.state.doc,
    document = view.dom.ownerDocument!,
    active = document.activeElement;
  owner.pending = request;
  const attempt = () => {
    if (
      !owner.alive ||
      views.get(view) !== owner ||
      owner.pending !== request ||
      owner.generation !== generation ||
      htmlTableContext(view.state) !== context ||
      view.state.doc !== doc ||
      htmlTableFocus(view.state) !== focus ||
      htmlTableGridSelection(view.state) !== range ||
      document.activeElement !== active
    )
      return;
    const entry = [...owner.mounted].find(
      (entry) =>
        entry.target.context === context && entry.target.table === table,
    );
    if (!entry) return;
    owner.pending = null;
    apply(entry);
  };
  view.requestMeasure({
    read: () => null,
    write: () => queueMicrotask(attempt),
  });
  return true;
}
export function htmlTableCellView(
  view: EditorView,
  table: number,
  row: number,
  column: number,
): HtmlCellInputView | null {
  return (
    [...(views.get(view)?.mounted ?? [])]
      .find((entry) => entry.target.table === table)
      ?.grid.cell(row, column) ?? null
  );
}
