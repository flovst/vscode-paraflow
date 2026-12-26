import {
  StateField,
  type Extension,
  type EditorState,
  type Text,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
} from "@codemirror/view";
import type { EditorLinkRuntime } from "../../links/interaction";
import type { LivePreviewDependencies } from "../../livePreview";
import type { TableTarget } from "./transaction";
import { tableContext } from "./context";
import { editorSearchReveal } from "../../codeMirrorSearch";
import { tableGridPresentation } from "./gridSelectionPresentation";
import { tableFocus, tableGridSelection } from "./state";
import { createMarkdownTableView, type MarkdownTableView } from "./tableView";
import type { TableCellInputView } from "./cellInputView";
import type { TableWrapPreference } from "./wrapPreference";
import { createContainerSource } from "../../containerSource";
import { containerPresentation } from "../../containerPresentation";
import { listContext } from "../structuredList/context";
import { listFoldAnchors } from "../structuredList/folding";
import { listMarkerFor } from "../structuredList/marker";
import { calloutFoldingChanged } from "../callout/folding";
import { calloutSourceIndex } from "../callout/sourceModel";
import {
  tablePresentationEnabled,
  tablePresentationVisible,
} from "./presentationState";

export interface TablePresentationOptions {
  links?: EditorLinkRuntime;
  tableAutoWrap?: TableWrapPreference;
  preview: LivePreviewDependencies;
  onError(error: unknown): void;
  onEnter(
    view: EditorView,
    target: TableTarget,
    row: number,
    column: number,
  ): void;
  onKeyDown?(
    event: KeyboardEvent,
    view: EditorView,
    target: TableTarget,
    row: number,
    column: number,
  ): void;
  onCheckbox?(view: EditorView, position: number): boolean;
}
interface MountedTable {
  grid: MarkdownTableView;
  table: number;
  owner: Set<MountedTable>;
  options: TablePresentationOptions;
}
const mounted = new WeakMap<HTMLElement, MountedTable>();
const views = new WeakMap<EditorView, Set<MountedTable>>();

class TableWidget extends WidgetType {
  constructor(
    readonly table: number,
    readonly options: TablePresentationOptions,
    readonly topLevelSource: Text | null,
  ) {
    super();
  }
  eq(other: TableWidget): boolean {
    // Keep CM's measured block height when unrelated prose changes. The
    // update listener refreshes cell targets even if CM reuses this widget.
    // Container rails and list markers still need updateDOM on a reparse.
    return this === other || (
      this.table === other.table &&
      this.options === other.options &&
      this.topLevelSource !== null &&
      other.topLevelSource !== null &&
      this.topLevelSource.eq(other.topLevelSource)
    );
  }
  private decorate(dom: HTMLElement, view: EditorView) {
    const state = view.state,
      context = tableContext(state)!,
      table = context.tables[this.table];
    const tree = context.tree,
      containers = createContainerSource(state.doc, tree);
    let node = tree.resolveInner(table.syntax.from, 1);
    while (node.name !== "Table") node = node.parent!;
    const first = state.doc.lineAt(table.syntax.from);
    const lists = listContext(state)?.model ?? null;
    const path = containers.ancestors(node, first);
    const geometry = containerPresentation(
      lists,
      path,
      calloutSourceIndex(state.doc, tree),
      table.syntax.to,
    );
    dom.style.cssText = path.length
      ? `${geometry.style};${geometry.railStyle}`
      : "";
    for (const marker of dom.querySelectorAll(
      ":scope > .paraflow-list-marker",
    ))
      marker.remove();
    lists?.items.forEach((item, index) => {
      if (
        item.lineNumber === first.number &&
        path.some(
          (part) =>
            part.kind === "list" && part.syntax.from === item.syntax.from,
        )
      )
        dom.append(
          listMarkerFor(state, index, this.options.onCheckbox).toDOM(view),
        );
    });
  }
  toDOM(view: EditorView): HTMLElement {
    let set = views.get(view);
    if (!set) views.set(view, (set = new Set()));
    const grid = createMarkdownTableView(
      view,
      { model: tableContext(view.state)!, table: this.table },
      {
        tableAutoWrap: this.options.tableAutoWrap,
        preview: this.options.preview,
        links: this.options.links,
        onError: this.options.onError,
        onKeyDown: (event, row, column) =>
          this.options.onKeyDown?.(
            event,
            view,
            { model: tableContext(view.state)!, table: entry.table },
            row,
            column,
          ),
        onEnter: (row, column) =>
          this.options.onEnter(
            view,
            { model: tableContext(view.state)!, table: entry.table },
            row,
            column,
          ),
      },
    );
    const entry = {
      grid,
      table: this.table,
      owner: set,
      options: this.options,
    };
    const dom = view.dom.ownerDocument!.createElement("div");
    dom.className = "paraflow-table-block";
    dom.contentEditable = "false";
    dom.append(grid.dom);
    this.decorate(dom, view);
    mounted.set(dom, entry);
    set.add(entry);
    return dom;
  }
  updateDOM(dom: HTMLElement, view: EditorView): boolean {
    const entry = mounted.get(dom)!;
    if (entry.options !== this.options) return false;
    entry.table = this.table;
    entry.grid.refresh({ model: tableContext(view.state)!, table: this.table });
    this.decorate(dom, view);
    return true;
  }
  ignoreEvent(): boolean {
    return true;
  }
  destroy(dom: HTMLElement): void {
    const entry = mounted.get(dom)!;
    entry.grid.destroy();
    entry.owner.delete(entry);
    mounted.delete(dom);
  }
}

export function createTablePresentationExtension(
  options: TablePresentationOptions,
): Extension {
  const focusBridge = ViewPlugin.define((view) => {
    const document = view.dom.ownerDocument!;
    let alive = true,
      eligible = false,
      generation = 0,
      pendingActive: Element | null = null;
    return {
      update(update) {
        for (const entry of views.get(view) ?? []) entry.grid.update(update);
        const active = document.activeElement;
        eligible =
          [...(views.get(view) ?? [])].some(
            (entry) =>
              active === entry.grid.dom ||
              (active?.classList.contains("paraflow-table-cell-input") &&
                entry.grid.dom.contains(active)),
          ) ||
          (pendingActive !== null && active === pendingActive);
        pendingActive = null;
        generation++;
      },
      afterUpdate() {
        if (
          !eligible ||
          !tableFocus(view.state) ||
          tableGridSelection(view.state)
        )
          return;
        const expectedActive = document.activeElement,
          version = generation;
        // A newly mounted CM panel deliberately takes focus during the same
        // update. Do not restore a cell over its search input.
        if (expectedActive?.closest('.cm-panels')) return;
        pendingActive = expectedActive;
        queueMicrotask(() => {
          if (!alive || version !== generation) return;
          pendingActive = null;
          if (document.activeElement !== expectedActive) return;
          const focus = tableFocus(view.state);
          if (!focus) return;
          const index = tableContext(view.state)!.tables.findIndex(
            (table) => table.syntax.from === focus.tableFrom,
          );
          const entry = [...(views.get(view) ?? [])].find(
            (value) => value.table === index,
          );
          if (entry && !entry.grid.dom.contains(document.activeElement))
            entry.grid.focus(focus.row, focus.column, focus.anchor, focus.head);
        });
      },
      destroy() {
        alive = false;
        pendingActive = null;
        generation++;
      },
    };
  });
  const decorations = (state: EditorState): DecorationSet => {
    const model = tableContext(state);
    if (!model) return Decoration.none;
    return Decoration.set(
      model.tables.flatMap((table, index) =>
        tablePresentationVisible(state, index)
          ? [
              Decoration.replace({
                block: true,
                widget: new TableWidget(
                  index,
                  options,
                  model.tree.topNode.childAfter(table.syntax.from)?.name === "Table"
                    ? model.source.slice(table.syntax.from, table.syntax.to)
                    : null,
                ),
              }).range(
                state.doc.lineAt(table.syntax.from).from,
                state.doc.lineAt(table.syntax.to).to,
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
      tableContext(tr.startState) !== tableContext(tr.state) ||
      listFoldAnchors(tr.startState) !== listFoldAnchors(tr.state) ||
      calloutFoldingChanged(tr.startState, tr.state)
        ? decorations(tr.state)
        : value,
    provide: (field) => EditorView.decorations.from(field),
  });
  return [
    tablePresentationEnabled.of(true),
    presentation,
    focusBridge,
    EditorView.scrollHandler.of((view, range) => {
      const focus = tableFocus(view.state),
        model = tableContext(view.state);
      if (!focus || !model) return false;
      const entry = [...(views.get(view) ?? [])].find(
        (entry) => model.tables[entry.table].syntax.from === focus.tableFrom,
      );
      if (!entry) return false;
      const table = model.tables[entry.table];
      if (
        range.head < table.syntax.from ||
        range.head > table.syntax.to ||
        !entry.grid.dom.contains(view.dom.ownerDocument!.activeElement)
      )
        return false;
      // Root source coordinates cover the entire block widget; reveal the
      // actual destination cell, including its own horizontal scroller.
      entry.grid.cell(focus.row, focus.column).dom.scrollIntoView({
        block: "nearest",
        inline: "nearest",
      });
      return true;
    }),
    tableGridPresentation,
    EditorView.baseTheme({
      ".paraflow-table-toolbar": {
        position: "fixed",
        zIndex: "4",
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        gap: ".3em",
        // Keep toolbar buttons above the column drag band.
        paddingBlock: ".12em .42em",
        boxSizing: "border-box",
        font: ".85em system-ui, sans-serif",
        fontSize:
          "min(.85em, calc(var(--paraflow-table-toolbar-width, 100vw) / 18))",
        color:
          "color-mix(in srgb, var(--paraflow-foreground, CanvasText) 62%, var(--paraflow-background, Canvas))",
        visibility: "hidden",
        pointerEvents: "none",
      },
      ".paraflow-table-toolbar[data-table-toolbar-visible]": {
        visibility: "visible",
      },
      ".paraflow-table-toolbar[data-table-toolbar-visible] :is(.paraflow-table-toolbar-group > button, .paraflow-table-menu-trigger)":
        { pointerEvents: "auto" },
      ".paraflow-table-toolbar details[open] .paraflow-table-menu-panel": {
        visibility: "visible",
        pointerEvents: "auto",
      },
      ".paraflow-table-toolbar-group": {
        display: "flex",
        alignItems: "center",
        gap: ".15em",
        minWidth: "0",
      },
      ".paraflow-table-toolbar-align": {
        borderInlineStart:
          "1px solid var(--paraflow-table-border, ButtonBorder)",
        paddingInlineStart: ".35em",
        marginInlineStart: ".2em",
      },
      ".paraflow-table-toolbar-group > details": { minWidth: "0" },
      ".paraflow-table-menu-panel": {
        position: "fixed",
        zIndex: "999",
        left: "4px",
        boxSizing: "border-box",
        inlineSize: "max-content",
        maxInlineSize: "calc(100vw - 8px)",
        overflow: "auto",
        overscrollBehavior: "contain",
        background: "Canvas",
        color: "CanvasText",
        border: "1px solid ButtonBorder",
        borderRadius: "6px",
        boxShadow: "0 3px 12px #0003",
        padding: ".4em",
        font: "13px system-ui, sans-serif",
      },
      ".paraflow-table-menu-panel:has([data-table-panel=size]:not([hidden]))":
        { inlineSize: "15em" },
      ".paraflow-table-toolbar-status": {
        margin: ".35em .5em .15em",
        maxInlineSize: "24em",
        overflowWrap: "anywhere",
      },
      ".paraflow-table-conversion-review [role=alert]": {
        maxInlineSize: "28em",
        maxBlockSize: "12em",
        overflow: "auto",
        whiteSpace: "pre-line",
        overflowWrap: "anywhere",
        padding: ".4em",
      },
      ".paraflow-table-toolbar-status:empty": { display: "none" },
      ".paraflow-html-table-parameters": { display: "grid", gap: ".25em" },
      ".paraflow-table-actions [data-table-panel=more] > .paraflow-table-action-group":
        {
          display: "grid",
          padding: ".2em 0",
          borderBlockStart: "1px solid ButtonBorder",
        },
      ":is([data-table-panel=more], [data-table-panel=source]) button:is([role=menuitem], [role=menuitemcheckbox])":
        {
          display: "block",
          width: "100%",
          textAlign: "start",
          padding: ".3em 1.8em .3em .5em",
          position: "relative",
          font: "inherit",
          color: "inherit",
          background: "transparent",
          border: "0",
          borderRadius: "3px",
        },
      ":is([data-table-panel=more], [data-table-panel=source]) button:is([role=menuitem], [role=menuitemcheckbox]):enabled:is(:hover, :focus-visible)":
        {
          background: "color-mix(in srgb, Highlight 14%, Canvas)",
        },
      "[data-table-panel=more] button[aria-checked=true]::after": {
        content: '"✓"',
        position: "absolute",
        insetInlineEnd: ".5em",
      },
      ".paraflow-table-size-chooser": {
        flexBasis: "100%",
        minWidth: "0",
      },
      ".paraflow-table-size-grid": {
        display: "grid",
        inlineSize: "100%",
        gap: "2px",
      },
      ".paraflow-table-size-grid [role=row]": {
        display: "grid",
        gridTemplateColumns: "repeat(10, minmax(0, 1fr))",
        gap: "2px",
      },
      ".paraflow-table-size-grid button": {
        display: "block",
        width: "100%",
        aspectRatio: "1",
        padding: "0",
        border: "1px solid var(--paraflow-table-border, ButtonBorder)",
        borderRadius: "2px",
        background: "var(--paraflow-table-alternate, ButtonFace)",
        cursor: "pointer",
      },
      ".paraflow-table-size-grid button[data-table-size-highlighted]": {
        background: "color-mix(in srgb, currentColor 16%, Canvas)",
      },
      ".paraflow-table-size-grid[data-table-size-preview] button[data-table-size-highlighted]":
        {
          background: "color-mix(in srgb, Highlight 30%, Canvas)",
          borderColor: "color-mix(in srgb, Highlight 60%, Canvas)",
        },
      ".paraflow-table-size-grid button:focus-visible": {
        outline: "2px solid Highlight",
        outlineOffset: "-1px",
      },
      ".paraflow-table-size-grid button:disabled": { cursor: "default" },
      ".paraflow-table-size-inputs": {
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        columnGap: ".5em",
        inlineSize: "100%",
        borderBlockStart:
          "1px solid var(--paraflow-table-border, ButtonBorder)",
        marginBlockStart: ".35em",
        paddingBlockStart: ".5em",
      },
      ".paraflow-table-toolbar-group > button, .paraflow-table-menu-trigger":
        {
          display: "grid",
          placeItems: "center",
          boxSizing: "border-box",
          flex: "0 1 1.7em",
          inlineSize: "1.7em",
          blockSize: "1.15em",
          minInlineSize: "1em",
          font: "inherit",
          lineHeight: "1",
          cursor: "pointer",
          listStyle: "none",
          padding: "0",
          border: "0",
          borderRadius: ".2em",
          background: "transparent",
          color: "inherit",
        },
      ".paraflow-table-toolbar-group > button.paraflow-table-toolbar-source":
        {
          flex: "0 0 auto",
          inlineSize: "auto",
          paddingInline: ".3em",
          fontSize: ".78em",
          whiteSpace: "nowrap",
        },
      ".paraflow-table-toolbar-group > button:disabled": {
        opacity: ".45",
        cursor: "default",
      },
      ".paraflow-table-toolbar-group > button > svg, .paraflow-table-menu-trigger > svg":
        {
          width: "1.08em",
          maxWidth: "100%",
          height: "1.08em",
          fill: "none",
          stroke: "currentColor",
          strokeWidth: "1.55",
          strokeLinecap: "round",
          strokeLinejoin: "round",
          pointerEvents: "none",
        },
      ".paraflow-table-toolbar-group > button:enabled:is(:hover, :focus-visible, [aria-expanded=true]), .paraflow-table-menu-trigger:is(:hover, :focus-visible, [aria-expanded=true])":
        {
          backgroundColor: "var(--paraflow-table-header, ButtonFace)",
          color: "var(--paraflow-foreground, CanvasText)",
        },
      ".paraflow-table-toolbar-group > button[aria-pressed=true]": {
        backgroundColor: "color-mix(in srgb, Highlight 12%, transparent)",
        color: "var(--paraflow-source-link, Highlight)",
      },
      ".paraflow-table-toolbar-group > button:focus-visible, .paraflow-table-menu-trigger:focus-visible":
        {
          outline: "1px solid var(--paraflow-source-link, Highlight)",
          outlineOffset: "-1px",
        },
      ":is(.paraflow-markdown-table, .paraflow-html-table) thead": {
        backgroundColor:
          "var(--paraflow-table-header, color-mix(in srgb, currentColor 6%, transparent))",
      },
      ":is(.paraflow-markdown-table, .paraflow-html-table)": {
        // Make the column drag band hit-testable inside the scroller.
        position: "relative",
        insetBlockStart: "-.35em",
        paddingBlockStart: ".35em",
        marginBlockEnd: "-.35em",
      },
      ".cm-content > .paraflow-html-table": {
        paddingBlockStart: "calc(var(--paraflow-table-toolbar-gap) + .35em)",
      },
      ":is(.paraflow-markdown-table, .paraflow-html-table) tbody tr:nth-child(even)":
        {
          backgroundColor:
            "var(--paraflow-table-alternate, color-mix(in srgb, currentColor 3%, transparent))",
        },
      ".paraflow-table-action-group": {
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        gap: ".25em",
        padding: ".2em .4em",
      },
      ".paraflow-table-action-group > span": { minWidth: "5em" },
      ".paraflow-table-action-group > button": {
        font: "inherit",
        padding: ".15em .4em",
        color: "ButtonText",
        background: "ButtonFace",
        border: "1px solid ButtonBorder",
        borderRadius: ".2em",
      },
      ".paraflow-table-menu-panel button:disabled": { opacity: ".45" },
      ".paraflow-table-menu-panel input[type=number]": {
        width: "4.5em",
        minWidth: "0",
        boxSizing: "border-box",
        color: "FieldText",
        background: "Field",
        border: "1px solid ButtonBorder",
      },
      ".paraflow-table-size-inputs input[type=number]": {
        appearance: "textfield",
        font: "inherit",
        fontVariantNumeric: "tabular-nums",
        textAlign: "center",
        padding: ".15em .2em",
        borderRadius: "3px",
      },
      ".paraflow-table-menu-panel label": { whiteSpace: "nowrap" },
      ".paraflow-table-actions button[aria-pressed=true]": {
        outline: "2px solid Highlight",
      },
      ".paraflow-table-actions :focus-visible": {
        outline: "2px solid Highlight",
      },
      ".paraflow-table-block": {
        // Keep the grid's minimum width inside its own scroller.
        contain: "inline-size",
        position: "relative",
        boxSizing: "border-box",
        maxWidth: "100%",
        paddingLeft: "var(--paraflow-container-padding)",
        paddingBlockStart: "var(--paraflow-table-toolbar-gap)",
      },
      '.cm-content[data-paraflow-editor-mode="live"]': {
        "--paraflow-table-toolbar-gap": "1.55em",
      },
      ".paraflow-table-block::before": {
        content: '""',
        position: "absolute",
        pointerEvents: "none",
        inset: "0",
        backgroundImage: "var(--paraflow-container-rail-images)",
        backgroundPosition: "var(--paraflow-container-rail-offsets)",
        backgroundSize: "var(--paraflow-container-rail-sizes)",
        backgroundRepeat: "no-repeat",
      },
      ".paraflow-table-block > .paraflow-list-marker": {
        position: "absolute",
        left: "var(--paraflow-list-marker-offset)",
        top: "calc(var(--paraflow-table-toolbar-gap) + .35em)",
        marginLeft: "0",
      },
    }),
    EditorView.updateListener.of((update) => {
      for (const entry of views.get(update.view) ?? [])
        entry.grid.refresh({
          model: tableContext(update.state)!,
          table: entry.table,
        });
      update.view.plugin(focusBridge)!.afterUpdate();
    }),
  ];
}
export function focusMarkdownTable(
  view: EditorView,
  table: number,
  row: number,
  column: number,
  anchor: number,
  head: number,
): boolean {
  const entry = [...(views.get(view) ?? [])].find(
    (value) => value.table === table,
  );
  return entry?.grid.focus(row, column, anchor, head) ?? false;
}
export function restoreMarkdownTableFocus(view: EditorView): boolean {
  const model = tableContext(view.state),
    focus = tableFocus(view.state),
    range = tableGridSelection(view.state);
  if (!model || !focus) return false;
  const table = model.tables.findIndex(
    (t) => t.syntax.from === focus.tableFrom,
  );
  view.dispatch({ effects: EditorView.scrollIntoView(focus.tableFrom) });
  const apply = () => {
    const entry = [...(views.get(view) ?? [])].find((e) => e.table === table);
    if (!entry) return;
    if (range) {
      entry.grid.dom.focus({ preventScroll: true });
      view.dom.ownerDocument!.getSelection()?.removeAllRanges();
    } else entry.grid.focus(focus.row, focus.column, focus.anchor, focus.head);
  };
  const doc = view.state.doc,
    active = view.dom.ownerDocument!.activeElement;
  apply();
  view.requestMeasure({
    read: () => null,
    write: () => {
      if (
        view.state.doc === doc &&
        tableContext(view.state) === model &&
        tableFocus(view.state) === focus &&
        tableGridSelection(view.state) === range &&
        view.dom.ownerDocument!.activeElement === active
      )
        apply();
    },
  });
  return true;
}
export function markdownTableCellView(
  view: EditorView,
  table: number,
  row: number,
  column: number,
): TableCellInputView | null {
  return (
    [...(views.get(view) ?? [])]
      .find((entry) => entry.table === table)
      ?.grid.cell(row, column) ?? null
  );
}
