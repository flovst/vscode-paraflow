import { StateField, type Extension } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import { createContainerSource } from "../../containerSource";
import { containerPresentation } from "../../containerPresentation";
import { listContext } from "../structuredList/context";
import { tableContext } from "./context";
import { resolveTableBlock } from "./blockOwner";
import { tableExit, type TableExit } from "./exitState";
import { tableFocus } from "./state";
import { htmlTableFocus } from "./htmlState";
import { focusMarkdownTable } from "./presentation";
import { focusHtmlTable, restoreHtmlTableFocus } from "./htmlPresentation";
import { tableCellSource } from "./sourceModel";
import {
  createTableBlockExitInput,
  type TableBlockExitInput,
} from "./blockExitInputView";

interface MountedExit {
  widget: ExitWidget;
  input: TableBlockExitInput;
  owner: Set<MountedExit>;
}
const controls = new WeakMap<HTMLElement, MountedExit>();
const views = new WeakMap<EditorView, Set<MountedExit>>();
const focusRequests = new WeakMap<EditorView, object>();
export function focusTableExit(view: EditorView): boolean {
  const exit = tableExit(view.state);
  if (!exit) return false;
  const mounted = [...(views.get(view) ?? [])].find(
    (e) => e.widget.exit === exit,
  );
  if (mounted) return mounted.input.focus();
  const request = {},
    doc = view.state.doc,
    active = view.dom.ownerDocument!.activeElement;
  focusRequests.set(view, request);
  view.requestMeasure({
    read: () => null,
    write: () => {
      if (
        focusRequests.get(view) !== request ||
        tableExit(view.state) !== exit ||
        view.state.doc !== doc ||
        view.dom.ownerDocument!.activeElement !== active
      )
        return;
      focusRequests.delete(view);
      [...(views.get(view) ?? [])]
        .find((e) => e.widget.exit === exit)
        ?.input.focus();
    },
  });
  return true;
}
function returnToTable(view: EditorView, exit: TableExit, collapse: boolean) {
  const owner = resolveTableBlock(view.state, exit.tableFrom);
  if (!owner) return;
  if (owner.kind === "markdown") {
    const { model, table: index } = owner.target,
      table = model.tables[index];
    const row = exit.direction > 0 ? table.rows.length - 1 : 0,
      column = exit.direction > 0 ? table.alignments.length - 1 : 0;
    focusMarkdownTable(
      view,
      index,
      row,
      column,
      collapse && exit.direction > 0
        ? tableCellSource(model, index, row, column).length
        : 0,
      collapse && exit.direction < 0
        ? 0
        : tableCellSource(model, index, row, column).length,
    );
  } else {
    const entry = owner.target.context.tables[owner.target.table];
    if (entry.kind !== "table") return;
    const origins = entry.content.grid.anchors;
    const origin = origins[exit.direction > 0 ? origins.length - 1 : 0];
    focusHtmlTable(
      view,
      owner.target.table,
      origin.row,
      origin.column,
      collapse && exit.direction > 0
        ? origin.cell.body.to - origin.cell.body.from
        : 0,
      collapse && exit.direction < 0
        ? 0
        : origin.cell.body.to - origin.cell.body.from,
    );
  }
}
class ExitWidget extends WidgetType {
  constructor(
    readonly exit: TableExit,
    readonly onError: (error: unknown) => void,
    readonly readOnly: boolean,
  ) {
    super();
  }
  eq(other: ExitWidget) {
    return (
      this.exit === other.exit &&
      this.onError === other.onError &&
      this.readOnly === other.readOnly
    );
  }
  toDOM(view: EditorView): HTMLElement {
    const outer = view.dom.ownerDocument!.createElement("div"),
      owner = resolveTableBlock(view.state, this.exit.tableFrom)!;
    outer.className = "paraflow-table-exit";
    outer.contentEditable = "false";
    if (owner.kind === "markdown") {
      const tree = syntaxTree(view.state);
      let node = tree.resolveInner(owner.syntax.from, 1);
      while (node.name !== "Table") node = node.parent!;
      outer.style.cssText = containerPresentation(
        listContext(view.state)?.model ?? null,
        createContainerSource(view.state.doc, tree).ancestors(
          node,
          view.state.doc.lineAt(owner.syntax.from),
        ),
      ).style;
    } else outer.style.paddingLeft = "0";
    const input = createTableBlockExitInput(
      view,
      this.exit,
      this.onError,
      (collapse) => returnToTable(view, this.exit, collapse),
    );
    outer.append(input.dom);
    let set = views.get(view);
    if (!set) views.set(view, (set = new Set()));
    const entry = { widget: this, input, owner: set };
    set.add(entry);
    controls.set(outer, entry);
    return outer;
  }
  ignoreEvent() {
    return true;
  }
  updateDOM(dom: HTMLElement): boolean {
    const entry = controls.get(dom)!;
    if (
      entry.widget.exit !== this.exit ||
      entry.widget.onError !== this.onError
    )
      return false;
    entry.widget = this;
    return true;
  }
  destroy(dom: HTMLElement) {
    const entry = controls.get(dom)!;
    entry.input.destroy();
    entry.owner.delete(entry);
    controls.delete(dom);
  }
}
export function createTableExitExtension(
  onError: (error: unknown) => void,
): Extension {
  const build = (state: EditorView["state"]): DecorationSet => {
    const exit = tableExit(state);
    if (!exit) return Decoration.none;
    const owner = resolveTableBlock(state, exit.tableFrom)!;
    const line = state.doc.lineAt(
      owner.syntax[exit.direction < 0 ? "from" : "to"],
    );
    return Decoration.set([
      Decoration.widget({
        block: true,
        side: exit.direction,
        widget: new ExitWidget(exit, onError, state.readOnly),
      }).range(exit.direction < 0 ? line.from : line.to),
    ]);
  };
  const presentation = StateField.define<DecorationSet>({
    create: build,
    update: (value, tr) =>
      tableExit(tr.startState) !== tableExit(tr.state) ||
      tr.startState.readOnly !== tr.state.readOnly
        ? build(tr.state)
        : value,
    provide: (field) => EditorView.decorations.from(field),
  });
  const historyFocus = ViewPlugin.define((view) => {
    let eligible = false,
      generation = 0,
      alive = true;
    return {
      update(update: ViewUpdate) {
        focusRequests.delete(view);
        for (const entry of views.get(view) ?? []) entry.input.update(update);
        generation++;
        eligible =
          update.transactions.some(
            (tr) => tr.isUserEvent("undo") || tr.isUserEvent("redo"),
          ) && view.dom.contains(view.dom.ownerDocument!.activeElement);
      },
      afterUpdate() {
        if (!eligible) return;
        eligible = false;
        const version = generation,
          active = view.dom.ownerDocument!.activeElement;
        queueMicrotask(() => {
          if (
            !alive ||
            generation !== version ||
            active !== view.dom.ownerDocument!.activeElement
          )
            return;
          if (tableExit(view.state)) focusTableExit(view);
          else {
            const html = htmlTableFocus(view.state),
              md = tableFocus(view.state);
            if (html) {
              restoreHtmlTableFocus(view);
            } else if (md) {
              const index = tableContext(view.state)!.tables.findIndex(
                (t) => t.syntax.from === md.tableFrom,
              );
              focusMarkdownTable(
                view,
                index,
                md.row,
                md.column,
                md.anchor,
                md.head,
              );
            } else view.focus();
          }
        });
      },
      destroy() {
        alive = false;
        generation++;
        focusRequests.delete(view);
        views.delete(view);
      },
    };
  });
  return [
    presentation,
    historyFocus,
    EditorView.updateListener.of((update) =>
      update.view.plugin(historyFocus)!.afterUpdate(),
    ),
    EditorView.baseTheme({
      ".paraflow-table-exit": {
        paddingLeft: "var(--paraflow-container-padding)",
      },
      ".paraflow-table-exit-input": {
        minHeight: "1.4em",
        whiteSpace: "pre-wrap",
        outline: "none",
      },
    }),
  ];
}
