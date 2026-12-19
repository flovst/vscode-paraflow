import type { EditorView, ViewUpdate } from "@codemirror/view";
import { htmlTableContext } from "./htmlContext";
import type { HtmlTableContent, HtmlTableCellContent } from "./htmlContent";
import { htmlTableCellAt } from "./htmlGrid";
import { htmlTableFocus, htmlTableGridSelection } from "./htmlState";
import type { HtmlTableTarget } from "./htmlTransaction";
import {
  createHtmlCellInputView,
  type HtmlCellInputOptions,
  type HtmlCellInputView,
} from "./htmlCellInputView";
import { bindTableCellPointer } from "./cellPointer";

export interface HtmlTableView {
  readonly dom: HTMLElement;
  cell(row: number, column: number): HtmlCellInputView;
  focus(row: number, column: number, anchor: number, head: number): boolean;
  focusAtPoint(x: number, y: number): void;
  update(update: ViewUpdate): void;
  refresh(target: HtmlTableTarget): void;
  destroy(): void;
}

type Presentation = Pick<HtmlTableCellContent, "attributes" | "styles">;
interface ElementView {
  dom: HTMLElement;
  presentation: Presentation;
  baseline(): void;
}

function sameTopology(a: HtmlTableContent, b: HtmlTableContent): boolean {
  return (
    a.groups.length === b.groups.length &&
    a.groups.every(
      (group, i) =>
        group.group.kind === b.groups[i].group.kind &&
        group.rows.length === b.groups[i].rows.length,
    ) &&
    a.grid.rows === b.grid.rows &&
    a.grid.columns === b.grid.columns &&
    a.grid.anchors.length === b.grid.anchors.length &&
    a.grid.anchors.every((origin, i) => {
      const next = b.grid.anchors[i];
      return (
        origin.row === next.row &&
        origin.column === next.column &&
        origin.groupIndex === next.groupIndex &&
        origin.cell.role === next.cell.role &&
        origin.cell.rowSpan === next.cell.rowSpan &&
        origin.cell.columnSpan === next.cell.columnSpan
      );
    })
  );
}

export function createHtmlTableView(
  view: EditorView,
  target: HtmlTableTarget,
  options: HtmlCellInputOptions,
): HtmlTableView {
  function checked(next: HtmlTableTarget): HtmlTableContent {
    if (
      next.context !== htmlTableContext(view.state) ||
      next.context.source !== view.state.doc
    )
      throw Error("EDITOR_HTML_TABLE_VIEW_STALE");
    const entry = next.context.tables[next.table];
    if (!entry) throw new RangeError("Invalid HTML table target");
    if (entry.kind !== "table") throw Error("EDITOR_HTML_TABLE_VIEW_OPAQUE");
    return entry.content;
  }
  let content = checked(target);
  const document = view.dom.ownerDocument!,
    dom = document.createElement("div");
  dom.className = "paraflow-html-table";
  dom.contentEditable = "false";
  Object.assign(dom.style, {
    overflowX: "auto",
    maxWidth: "100%",
    minWidth: "0",
    boxSizing: "border-box",
    paddingInline: ".35em",
  });
  let destroyed = false,
    readOnly = view.state.readOnly,
    generation = 0;
  let recentActive: Element | null = null;
  let inputs: HtmlCellInputView[] = [];
  let elements: ElementView[] = [];
  const inputsByCell = new Map<Element, HtmlCellInputView>();
  let focusAtPoint: (x: number, y: number) => void;

  function present(element: ElementView, next: Presentation): void {
    for (const attribute of element.presentation.attributes)
      element.dom.removeAttribute(attribute.name);
    for (const style of element.presentation.styles)
      element.dom.style.removeProperty(style.property);
    element.baseline();
    for (const attribute of next.attributes)
      element.dom.setAttribute(attribute.name, attribute.value);
    for (const style of next.styles)
      element.dom.style.setProperty(style.property, style.value);
    element.presentation = next;
  }
  function structure(next: HtmlTableContent, build: boolean): void {
    let elementIndex = 0,
      inputIndex = 0;
    function element(
      tag: string,
      parent: HTMLElement,
      presentation: Presentation,
      baseline: (el: HTMLElement) => void = () => {},
    ) {
      let record: ElementView;
      if (build) {
        const el = document.createElement(tag);
        record = { dom: el, presentation, baseline: () => baseline(el) };
        elements.push(record);
        parent.append(el);
      } else record = elements[elementIndex];
      elementIndex++;
      present(record, presentation);
      return record.dom;
    }
    const table = element("table", dom, next, (el) => {
      el.style.borderCollapse = "collapse";
      el.style.tableLayout = "auto";
      el.style.width = "100%";
      el.style.textAlign = "start";
    });
    for (const group of next.groups) {
      const parent =
        group.group.kind === "implicit-body"
          ? table
          : element(group.group.kind, table, group);
      for (const row of group.rows) {
        const tr = element("tr", parent, row);
        for (const cell of row.cells) {
          const td = element(cell.cell.role, tr, cell, (el) => {
            el.style.border = "var(--paraflow-table-cell-border, 1px solid var(--paraflow-table-border, ButtonBorder))";
            el.style.padding =
              "var(--paraflow-table-cell-padding, .35em .5em)";
            el.style.minWidth = "1em";
            el.style.overflowWrap = "anywhere";
            el.style.textAlign = "inherit";
            el.style.verticalAlign =
              "var(--paraflow-table-cell-vertical-align, top)";
          }) as HTMLTableCellElement;
          td.rowSpan = cell.cell.rowSpan;
          td.colSpan = cell.cell.columnSpan;
          const origin = next.grid.anchors[inputIndex];
          if (build) {
            const input = createHtmlCellInputView(
              view,
              target,
              origin.row,
              origin.column,
              options,
            );
            inputs.push(input);
            td.append(input.dom);
            inputsByCell.set(td, input);
          } else
            inputs[inputIndex].refresh(
              target,
              origin.row,
              origin.column,
              false,
            );
          inputIndex++;
        }
      }
    }
    if (build)
      focusAtPoint = bindTableCellPointer(
        table as HTMLTableElement,
        inputsByCell,
        options.onError,
      );
  }
  function cell(row: number, column: number): HtmlCellInputView {
    htmlTableCellAt(content.grid, row, column);
    return inputs[content.grid.slots[row][column]];
  }
  structure(content, true);
  return {
    dom,
    cell,
    focus(row, column, anchor, head) {
      return !destroyed && cell(row, column).focus(anchor, head);
    },
    focusAtPoint(x, y) {
      focusAtPoint(x, y);
    },
    update(update) {
      if (destroyed) return;
      const active = document.activeElement;
      recentActive =
        active && inputs.some((input) => input.dom.contains(active))
          ? active
          : null;
      // Every transaction reaches the old controllers before an owner refresh.
      for (const input of inputs) input.update(update);
    },
    refresh(next) {
      if (destroyed) return;
      const nextContent = checked(next),
        version = ++generation;
      const active = document.activeElement;
      const owned =
        !!active && inputs.some((input) => input.dom.contains(active));
      const canRestore =
        active === dom ||
        owned ||
        (!!recentActive &&
          (active === document.body || active === recentActive));
      recentActive = null;
      if (
        next.context === target.context &&
        next.table === target.table &&
        view.state.readOnly === readOnly
      )
        return;
      const reuse = sameTopology(content, nextContent);
      target = next;
      readOnly = view.state.readOnly;
      if (!reuse) {
        const table = elements[0].dom;
        for (const input of inputs) input.destroy();
        inputs = [];
        elements = [];
        inputsByCell.clear();
        table.remove();
      }
      structure(nextContent, !reuse);
      content = nextContent;
      const focus = htmlTableFocus(view.state),
        range = htmlTableGridSelection(view.state);
      if (
        !canRestore ||
        !focus ||
        focus.tableFrom !==
          target.context.tables[target.table].table.syntax.from
      )
        return;
      const expectedActive = document.activeElement;
      if (expectedActive !== document.body && expectedActive !== active) return;
      queueMicrotask(() => {
        if (
          destroyed ||
          generation !== version ||
          document.activeElement !== expectedActive ||
          htmlTableContext(view.state) !== target.context ||
          view.state.doc !== target.context.source ||
          htmlTableFocus(view.state) !== focus ||
          htmlTableGridSelection(view.state) !== range
        )
          return;
        if (range?.tableFrom === focus.tableFrom) {
          dom.focus({ preventScroll: true });
          document.getSelection()?.removeAllRanges();
          return;
        }
        const input = cell(focus.row, focus.column);
        if (!input.composing) input.focus(focus.anchor, focus.head);
      });
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      generation++;
      recentActive = null;
      for (const input of inputs) input.destroy();
      dom.remove();
    },
  };
}
