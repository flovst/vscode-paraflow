import { createTableConversionControls } from "./conversionControls";
import {
  contextMenuIcons as icons,
  type ContextMenuGroup,
  type ContextMenuItem,
} from "../../interaction/contextMenu";
import {
  attachTableContextMenu,
  tableMenuButton,
  tableMenuNavigation,
} from "./contextMenu";
import { addTableMenu } from "./menuTrigger";
import { tableLabel } from "./labels";
import { createTableSizeChooser } from "./toolbarSize";
import type { EditorState } from "@codemirror/state";
import type { EditorView, ViewUpdate } from "@codemirror/view";
import { htmlTableContext } from "./htmlContext";
import { focusHtmlTable } from "./htmlPresentation";
import { closeHtmlTableSelection } from "./htmlGrid";
import {
  htmlTableFocus,
  htmlTableGridBounds,
  htmlTableGridSelection,
} from "./htmlState";
import { selectHtmlTableRange } from "./htmlGridSelectionTransaction";
import {
  resolveHtmlTableControlAction,
  type HtmlTableControlRequest,
} from "./htmlControlActions";
import type { HtmlTableView } from "./htmlTableView";
import { createHtmlTableFormatControls } from "./htmlFormatControls";
import { createHtmlTextFormatControls } from "./htmlTextFormatControls";
import {
  htmlTableColumnAlignmentPressed,
  runHtmlTableColumnAlignment,
  selectHtmlTableCell,
  type HtmlTableAction,
  type HtmlTableActionResult,
  type HtmlTableMergeTicket,
  type HtmlTableTarget,
} from "./htmlTransaction";

export interface HtmlTableStructureCommands {
  run(target: HtmlTableTarget, action: HtmlTableAction): HtmlTableActionResult;
  finish(
    ticket: HtmlTableMergeTicket,
    confirmed: boolean,
  ): HtmlTableActionResult;
}

function isSelection(
  action: ReturnType<typeof resolveHtmlTableControlAction>,
): action is {
  kind: "select-rows" | "select-columns";
  first: number;
  last: number;
} {
  return action.kind === "select-rows" || action.kind === "select-columns";
}

export function createHtmlTableToolbar(
  view: EditorView,
  grid: HtmlTableView,
  target: () => HtmlTableTarget,
  commands: HtmlTableStructureCommands,
  onError: (error: unknown) => void,
): {
  dom: HTMLDetailsElement;
  update(update: ViewUpdate): void;
  refresh(): void;
  destroy(): void;
} {
  const document = grid.dom.ownerDocument!,
    dom = document.createElement("details");
  const label = (value: string) => tableLabel(document, value);
  dom.className = "paraflow-html-table-actions";
  const menu = addTableMenu(dom, "HTML", {
    owner: grid.dom,
    anchor: () => grid.dom.querySelector("table")!,
    onToggle: syncMore,
    onPanelChange: () => cancel(),
  });
  const { summary, bar } = menu;
  const panel = menu.part("more");
  const source = menu.part("source");
  const size = menu.part("size");
  const parameters = document.createElement("div"),
    selected = document.createElement("p"),
    status = document.createElement("p"),
    confirmation = document.createElement("div");
  parameters.className = "paraflow-html-table-parameters";
  status.setAttribute("role", "status");
  status.className = "paraflow-table-toolbar-status";
  panel.append(confirmation, selected, parameters);
  menu.panel.append(status);
  const sizeButton = menu.button(menu.leading, "Resize table", "size");
  sizeButton.dataset.tablePanelButton = "";
  sizeButton.setAttribute("aria-haspopup", "dialog");
  sizeButton.setAttribute("aria-expanded", "false");
  const chooser = createTableSizeChooser(document, {
    columns: 1000,
    rows: 1000,
  });
  const { form: sizeForm, columns: columnCount, rows: rowCount } = chooser;
  size.append(sizeForm);
  sizeButton.addEventListener("click", () =>
    guard(() => {
      const owner = target(),
        entry = owner.context.tables[owner.table];
      if (entry.kind !== "table") return;
      columnCount.value = String(entry.content.grid.columns);
      rowCount.value = String(entry.content.grid.rows);
      status.textContent = "";
      chooser.mount();
      chooser.refresh();
      menu.select("size", sizeButton);
      if (dom.open) columnCount.focus({ preventScroll: true });
    }),
  );
  const deleteButton = menu.button(menu.trailing, "Delete table", "delete");
  deleteButton.addEventListener("click", () =>
    guard(() => {
      if (destroyed || !bar.isConnected || deleteButton.disabled) return;
      const outcome = commands.run(target(), { kind: "delete-table" });
      if (outcome.kind === "applied") {
        menu.close();
        view.focus();
      } else {
        menu.openAt("more", summary);
        result(outcome);
      }
    }),
  );
  const alignments = [
    { property: "text-align", value: "left", label: "Align left" },
    { property: "text-align", value: "center", label: "Align center" },
    { property: "text-align", value: "right", label: "Align right" },
    { property: "vertical-align", value: "top", label: "Align top" },
    { property: "vertical-align", value: "middle", label: "Align middle" },
    { property: "vertical-align", value: "bottom", label: "Align bottom" },
  ] as const;
  const groupHorizontal = menu.alignments("Horizontal column alignment");
  const groupVertical = menu.alignments("Vertical column alignment");
  const alignmentButtons = alignments.map((alignment) => {
    const { property, value, label } = alignment;
    const button = menu.button(
      property === "text-align" ? groupHorizontal : groupVertical,
      label,
      value,
    );
    button.addEventListener("click", () =>
      guard(() => {
        if (button.disabled || destroyed || !bar.isConnected) return;
        const owner = target();
        initializeCell(owner);
        const outcome = runHtmlTableColumnAlignment(view, owner, alignment);
        if (outcome.kind === "rejected") menu.openAt("more", summary);
        result(outcome);
      }),
    );
    return button;
  });
  let destroyed = false,
    initialized = false,
    initializedContext: HtmlTableTarget["context"] | null = null;
  let pending: HtmlTableMergeTicket | null = null;
  const fields: (HTMLInputElement | HTMLSelectElement)[] = [];
  const buttons: {
    dom: HTMLButtonElement;
    selection: boolean;
    range: boolean;
    unmerge: boolean;
  }[] = [];
  function guard(action: () => void) {
    try {
      action();
    } catch (error) {
      onError(error);
    }
  }
  function composing() {
    const owner = target(),
      entry = owner.context.tables[owner.table];
    return (
      view.composing ||
      (entry.kind === "table" &&
        entry.content.grid.anchors.some(
          (origin) => grid.cell(origin.row, origin.column).composing,
        ))
    );
  }
  function number(label: string) {
    const wrapper = document.createElement("label"),
      input = document.createElement("input");
    wrapper.append(document.createTextNode(tableLabel(document, label)), input);
    input.type = "number";
    input.min = "1";
    input.step = "1";
    parameters.append(wrapper);
    fields.push(input);
    return input;
  }
  function text(value: string) {
    const p = document.createElement("p");
    p.textContent = label(value);
    parameters.append(p);
  }
  function action(
    label: string,
    request: () => HtmlTableControlRequest,
    selection = false,
    range = false,
    unmerge = false,
  ) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = tableLabel(document, label);
    button.setAttribute("role", "menuitem");
    parameters.append(button);
    buttons.push({ dom: button, selection, range, unmerge });
    button.addEventListener("click", () =>
      guard(() => {
        if (
          destroyed ||
          !dom.isConnected ||
          !dom.open ||
          button.disabled ||
          composing() ||
          hasPending()
        )
          return;
        const owner = target(),
          entry = owner.context.tables[owner.table];
        if (
          owner.context !== htmlTableContext(view.state) ||
          entry.kind !== "table"
        )
          return;
        let resolved: ReturnType<typeof resolveHtmlTableControlAction>;
        try {
          resolved = resolveHtmlTableControlAction(entry.content, request());
        } catch (error) {
          if (!(error instanceof RangeError)) throw error;
          status.textContent = error.message;
          return;
        }
        if (isSelection(resolved)) {
          const rows = resolved.kind === "select-rows";
          const accepted = selectHtmlTableRange(
            view,
            owner,
            rows ? "rows" : "columns",
            {
              row: rows ? resolved.first : 0,
              column: rows ? 0 : resolved.first,
            },
            { row: rows ? resolved.last : 0, column: rows ? 0 : resolved.last },
          );
          status.textContent = accepted
            ? ""
            : tableLabel(document, "Selection unavailable.");
          refresh();
          if (accepted) focusWrapper();
          return;
        }
        result(commands.run(owner, resolved));
      }),
    );
  }
  text("Rows to change");
  const firstRow = number("First row"),
    lastRow = number("Last row"),
    rowDestination = number("Row destination");
  text(
    "Row destination is the insertion position after removing the selected rows.",
  );
  action(
    "Select rows",
    () => ({
      kind: "select-rows",
      first: firstRow.valueAsNumber,
      last: lastRow.valueAsNumber,
    }),
    true,
  );
  action("Delete rows", () => ({
    kind: "delete-rows",
    first: firstRow.valueAsNumber,
    last: lastRow.valueAsNumber,
  }));
  action("Move rows", () => ({
    kind: "move-rows",
    first: firstRow.valueAsNumber,
    last: lastRow.valueAsNumber,
    destination: rowDestination.valueAsNumber,
  }));
  text("Columns to change");
  const firstColumn = number("First column"),
    lastColumn = number("Last column"),
    columnDestination = number("Column destination");
  text(
    "Column destination is the insertion position after removing the selected columns.",
  );
  action(
    "Select columns",
    () => ({
      kind: "select-columns",
      first: firstColumn.valueAsNumber,
      last: lastColumn.valueAsNumber,
    }),
    true,
  );
  action("Delete columns", () => ({
    kind: "delete-columns",
    first: firstColumn.valueAsNumber,
    last: lastColumn.valueAsNumber,
  }));
  action("Move columns", () => ({
    kind: "move-columns",
    first: firstColumn.valueAsNumber,
    last: lastColumn.valueAsNumber,
    destination: columnDestination.valueAsNumber,
  }));
  const groupLabel = document.createElement("label"),
    group = document.createElement("select");
  groupLabel.append(document.createTextNode(label("Row group")), group);
  parameters.append(groupLabel);
  fields.push(group);
  const rowPosition = number("Row position");
  action("Insert row", () => ({
    kind: "insert-row",
    group: Number(group.value),
    position: rowPosition.valueAsNumber,
  }));
  const columnPosition = number("Column position");
  action("Insert column", () => ({
    kind: "insert-column",
    position: columnPosition.valueAsNumber,
  }));
  action("Merge cells", () => ({ kind: "merge" }), false, true);
  action("Unmerge cells", () => ({ kind: "unmerge" }), false, false, true);
  const format = createHtmlTableFormatControls(view, dom, panel, target, {
    summary,
    available: () =>
      !destroyed &&
      dom.isConnected &&
      dom.open &&
      !view.state.readOnly &&
      !composing() &&
      target().context === htmlTableContext(view.state),
    mergePending: () => pending !== null || textFormat.pending,
    changed: refresh,
    status: (message) => {
      status.textContent = message;
    },
    apply: (owner, action) =>
      result(commands.run(owner, { kind: "format", format: action })),
    focusWrapper,
    onError,
  });
  const textFormat = createHtmlTextFormatControls(view, dom, panel, target, {
    summary,
    available: () =>
      !destroyed &&
      dom.isConnected &&
      dom.open &&
      !view.state.readOnly &&
      !composing() &&
      target().context === htmlTableContext(view.state),
    mergePending: () => pending !== null || format.pending,
    changed: refresh,
    status: (message) => {
      status.textContent = message;
    },
    apply: (owner, action) =>
      result(commands.run(owner, { kind: "text-format", format: action })),
    focusWrapper,
    onError,
  });
  const conversion = createTableConversionControls(
    view,
    dom,
    source,
    () => ({ kind: "html", target: target() }),
    {
      composing,
      otherPending: () =>
        pending !== null || format.pending || textFormat.pending,
      status: (message) => {
        status.textContent = message;
        menu.position();
      },
      close: menu.close,
      onError,
    },
  );
  let conversionContext = target().context;
  function hasPending() {
    return !!pending || format.pending || textFormat.pending;
  }
  function focusWrapper() {
    grid.dom.tabIndex = -1;
    grid.dom.focus({ preventScroll: true });
    document.getSelection()?.removeAllRanges();
  }
  function clearPending() {
    const ticket = pending;
    pending = null;
    confirmation.replaceChildren();
    return ticket;
  }
  function cancel(focus = false) {
    conversion.cancel();
    if (format.cancel(focus) || textFormat.cancel(focus)) {
      refresh();
      return;
    }
    const active = document.activeElement;
    const returnToSummary = !!active && confirmation.contains(active);
    const ticket = clearPending();
    if (ticket) {
      status.textContent = label("Merge cancelled.");
      commands.finish(ticket, false);
    }
    refresh();
    if (focus) focusWrapper();
    else if (returnToSummary && document.activeElement === document.body)
      summary.focus({ preventScroll: true });
  }
  function result(value: HtmlTableActionResult) {
    if (value.kind === "confirmation-required") {
      pending = value.ticket;
      const message = document.createElement("p"),
        confirm = document.createElement("button"),
        cancelButton = document.createElement("button"),
        ticket = value.ticket;
      message.textContent = label(
        "Merge will discard content or attributes from {count} cells.",
      ).replace("{count}", String(ticket.discardedCells.length));
      confirm.type = cancelButton.type = "button";
      confirm.textContent = label("Confirm merge");
      cancelButton.textContent = label("Cancel");
      confirm.addEventListener("click", () =>
        guard(() => {
          if (destroyed || !dom.isConnected || pending !== ticket) return;
          clearPending();
          result(commands.finish(ticket, true));
        }),
      );
      cancelButton.addEventListener("click", () =>
        guard(() => {
          if (!destroyed && dom.isConnected && pending === ticket) cancel(true);
        }),
      );
      confirmation.append(message, confirm, cancelButton);
      status.textContent = "";
      refresh();
      menu.position();
      confirm.focus({ preventScroll: true });
    } else {
      status.textContent =
        value.kind === "rejected"
          ? value.reason === "nonempty-tracks"
            ? label(
                "Resize not applied: remove non-empty cells with the row or column actions first.",
              )
            : `Action rejected: ${value.reason}`
          : value.kind === "applied"
            ? ""
            : `Action ${value.kind}.`;
      refresh();
      if (value.kind === "applied") {
        dom.open = false;
        focusWrapper();
      }
    }
  }
  function groupLimit() {
    const entry = target().context.tables[target().table];
    if (entry.kind !== "table") return;
    const selectedGroup =
      entry.content.grid.table.groups[Number(group.value) - 1];
    rowPosition.max = String(selectedGroup.rows.length + 1);
  }
  group.addEventListener("change", () =>
    guard(() => {
      if (destroyed || hasPending()) return;
      const owner = target(),
        entry = owner.context.tables[owner.table];
      if (entry.kind !== "table") return;
      try {
        resolveHtmlTableControlAction(entry.content, {
          kind: "insert-row",
          group: Number(group.value),
          position: 1,
        });
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        status.textContent = error.message;
        return;
      }
      groupLimit();
      rowPosition.value = "1";
    }),
  );
  parameters.addEventListener("input", () => {
    if (!destroyed) refresh();
  });
  function resetRangeFields() {
    const focus = htmlTableFocus(view.state);
    const owner = target();
    const tableFrom = owner.context.tables[owner.table].table.syntax.from;
    const range = htmlTableGridSelection(view.state);
    const ownFocus = focus?.tableFrom === tableFrom ? focus : null;
    const bounds =
      range?.tableFrom === tableFrom ? htmlTableGridBounds(view.state) : null;
    firstRow.value = String((bounds?.top ?? ownFocus?.row ?? 0) + 1);
    lastRow.value = String((bounds?.bottom ?? ownFocus?.row ?? 0) + 1);
    firstColumn.value = String((bounds?.left ?? ownFocus?.column ?? 0) + 1);
    lastColumn.value = String((bounds?.right ?? ownFocus?.column ?? 0) + 1);
  }
  function refresh() {
    if (destroyed) return;
    const owner = target(),
      entry = owner.context.tables[owner.table];
    if (dom.open && !source.hidden && conversionContext !== owner.context)
      menu.close();
    conversionContext = owner.context;
    if (entry.kind !== "table") return;
    const content = entry.content,
      tableFrom = entry.table.syntax.from,
      range = htmlTableGridSelection(view.state),
      ownRange = range?.tableFrom === tableFrom ? range : null;
    if (initialized && initializedContext !== owner.context) {
      resetRangeFields();
      rowDestination.value =
        columnDestination.value =
        rowPosition.value =
        columnPosition.value =
          "1";
      group.replaceChildren(
        ...content.grid.table.groups.map((g, i) => {
          const option = document.createElement("option");
          option.value = String(i + 1);
          option.textContent = `${i + 1}: ${g.kind}`;
          return option;
        }),
      );
      group.value = "1";
      initializedContext = owner.context;
      groupLimit();
    }
    firstRow.max = lastRow.max = String(content.grid.rows);
    firstColumn.max = lastColumn.max = String(content.grid.columns);
    rowDestination.max = String(
      content.grid.rows -
        (lastRow.valueAsNumber - firstRow.valueAsNumber + 1) +
        1,
    );
    columnDestination.max = String(
      content.grid.columns -
        (lastColumn.valueAsNumber - firstColumn.valueAsNumber + 1) +
        1,
    );
    columnPosition.max = String(content.grid.columns + 1);
    const bounds = ownRange ? htmlTableGridBounds(view.state) : null;
    selected.textContent = bounds
      ? label("Selected cells: rows {rows}, columns {columns}")
          .replace("{rows}", `${bounds.top + 1}–${bounds.bottom + 1}`)
          .replace("{columns}", `${bounds.left + 1}–${bounds.right + 1}`)
      : label("Selected cells: none");
    for (const field of fields) field.disabled = hasPending();
    const alignmentUnavailable =
      hasPending() || composing() || view.state.readOnly;
    sizeButton.disabled = deleteButton.disabled = alignmentUnavailable;
    for (const field of [columnCount, rowCount])
      field.disabled = alignmentUnavailable;
    chooser.refresh();
    for (const [index, button] of alignmentButtons.entries()) {
      button.disabled = alignmentUnavailable;
      button.setAttribute(
        "aria-pressed",
        String(
          htmlTableColumnAlignmentPressed(view.state, owner, alignments[index]),
        ),
      );
    }
    const unmergeable = canUnmerge(owner);
    for (const button of buttons)
      button.dom.disabled =
        hasPending() ||
        composing() ||
        (!button.selection && view.state.readOnly) ||
        (button.range && !ownRange) ||
        (button.unmerge && !unmergeable) ||
        (button.selection && !content.grid.anchors.length);
    format.refresh();
    textFormat.refresh();
    conversion.refresh();
  }
  function valid(state: EditorState, ticket: HtmlTableMergeTicket) {
    return (
      !state.readOnly &&
      !composing() &&
      state.doc === ticket.doc &&
      htmlTableContext(state) === ticket.target.context &&
      state.selection === ticket.selection &&
      htmlTableFocus(state) === ticket.focus &&
      htmlTableGridSelection(state) === ticket.range
    );
  }
  function initialize() {
    if (panel.hidden) {
      refresh();
      return;
    }
    const firstOpen = !initialized;
    if (firstOpen) {
      initialized = true;
      refresh();
    }
    const owner = target(),
      entry = owner.context.tables[owner.table],
      focus = htmlTableFocus(view.state);
    if (
      firstOpen &&
      entry.kind === "table" &&
      focus?.tableFrom !== entry.table.syntax.from &&
      entry.content.grid.anchors.length
    ) {
      const first = entry.content.grid.anchors[0];
      selectHtmlTableRange(
        view,
        owner,
        "cells",
        { row: first.row, column: first.column },
        { row: first.row, column: first.column },
      );
    }
    refresh();
  }
  function toggle() {
    guard(() => {
      if (destroyed) return;
      if (!dom.open) cancel();
      else initialize();
    });
  }
  function openMore() {
    guard(() => {
      if (dom.open) {
        initialize();
        resetRangeFields();
        refresh();
        focusMore();
      }
    });
  }
  function syncMore() {
    if (dom.open && (!panel.hidden || !source.hidden)) {
      menu.panel.setAttribute("role", "menu");
      menu.panel.setAttribute(
        "aria-label",
        label(panel.hidden ? "Table source format" : "Table actions"),
      );
    } else {
      menu.panel.removeAttribute("role");
      menu.panel.removeAttribute("aria-label");
    }
  }
  function focusMore() {
    panel
      .querySelector<HTMLElement>("button:not(:disabled)")
      ?.focus({ preventScroll: true });
  }
  function initializeCell(owner: HtmlTableTarget) {
    const entry = owner.context.tables[owner.table];
    if (
      entry.kind !== "table" ||
      htmlTableFocus(view.state)?.tableFrom === entry.table.syntax.from
    )
      return;
    const first = entry.content.grid.anchors[0];
    if (first) selectHtmlTableCell(view, owner, first.row, first.column, 0, 0);
  }
  function openSource() {
    guard(() => {
      if (!dom.open || source.hidden) return;
      status.textContent = "";
      if (dom.open && !composing()) initializeCell(target());
      refresh();
      if (!conversion.button.disabled)
        conversion.button.focus({ preventScroll: true });
    });
  }
  function keydown(event: KeyboardEvent) {
    guard(() => {
      if (dom.open && (!panel.hidden || !source.hidden)) {
        if (event.key === "Tab") {
          menu.close();
          return;
        }
        tableMenuNavigation(event, menu.panel);
      }
      if (
        destroyed ||
        event.key !== "Escape" ||
        event.defaultPrevented ||
        event.isComposing ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (hasPending()) cancel(true);
      else {
        dom.open = false;
        focusWrapper();
      }
    });
  }
  function focusin() {
    guard(() => {
      // Gecko can deliver toggle after an open control already receives focus.
      if (dom.open && !initialized && dom.contains(document.activeElement))
        initialize();
      if (hasPending() && !grid.dom.contains(document.activeElement)) cancel();
    });
  }
  function compositionstart() {
    guard(() => {
      if (hasPending()) cancel();
      if (!source.hidden) menu.close();
      queueMicrotask(() => guard(refresh));
    });
  }
  function compositionend() {
    queueMicrotask(() => guard(refresh));
  }
  function submitSize(event: SubmitEvent) {
    event.preventDefault();
    event.stopPropagation();
    guard(() => {
      if (columnCount.disabled || destroyed || !bar.isConnected || !dom.open)
        return;
      try {
        const outcome = commands.run(target(), {
          kind: "resize",
          rows: rowCount.valueAsNumber,
          columns: columnCount.valueAsNumber,
        });
        if (outcome.kind === "noop") {
          menu.close();
          focusWrapper();
        } else result(outcome);
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        status.textContent = error.message;
      }
    });
  }
  function focused() {
    const owner = target(),
      focus = htmlTableFocus(view.state);
    return focus?.tableFrom ===
      owner.context.tables[owner.table].table.syntax.from
      ? focus
      : null;
  }
  function canUnmerge(owner: HtmlTableTarget): boolean {
    const entry = owner.context.tables[owner.table];
    if (entry.kind !== "table") return false;
    const { grid } = entry.content,
      tableFrom = entry.table.syntax.from,
      range = htmlTableGridSelection(view.state),
      focus = htmlTableFocus(view.state);
    const rect =
      range?.tableFrom === tableFrom
        ? htmlTableGridBounds(view.state)
        : focus?.tableFrom === tableFrom
          ? closeHtmlTableSelection(grid, {
              top: focus.row,
              left: focus.column,
              bottom: focus.row,
              right: focus.column,
            })
          : null;
    return (
      !!rect &&
      grid.anchors.some(
        (anchor) =>
          anchor.row >= rect.top &&
          anchor.row <= rect.bottom &&
          anchor.column >= rect.left &&
          anchor.column <= rect.right &&
          (anchor.cell.rowSpan > 1 || anchor.cell.columnSpan > 1),
      )
    );
  }
  function openParameters() {
    menu.openAt("more", summary);
    initialize();
    resetRangeFields();
    refresh();
    focusMore();
  }

  function nativeGroups(): readonly ContextMenuGroup[] {
    refresh();
    const owner = target();
    const entry = owner.context.tables[owner.table];
    const focus = focused();
    if (!focus || entry.kind !== "table") return [];
    const content = entry.content.grid;
    const bounds = htmlTableGridBounds(view.state) ?? {
      top: focus.row,
      bottom: focus.row,
      left: focus.column,
      right: focus.column,
    };
    const locked = composing() || hasPending();
    const command = (
      name: string,
      icon: string,
      change: HtmlTableAction,
      disabled = false,
    ): ContextMenuItem => ({
      label: label(name),
      icon,
      disabled: locked || view.state.readOnly || disabled,
      run: () =>
        guard(() => {
          if (
            destroyed ||
            !bar.isConnected ||
            target().context !== owner.context ||
            composing() ||
            hasPending()
          )
            return;
          const outcome = commands.run(target(), change);
          if (
            outcome.kind === "rejected" ||
            outcome.kind === "confirmation-required"
          )
            openParameters();
          result(outcome);
        }),
    });
    const select = (axis: "rows" | "columns"): ContextMenuItem => ({
      label: label(
        axis === "rows" ? "Select entire row" : "Select entire column",
      ),
      icon: axis === "rows" ? icons.rows : icons.columns,
      disabled: locked,
      run: () =>
        guard(() => {
          if (
            destroyed ||
            !bar.isConnected ||
            target().context !== owner.context ||
            composing() ||
            hasPending()
          )
            return;
          if (
            selectHtmlTableRange(
              view,
              target(),
              axis,
              { row: bounds.top, column: bounds.left },
              { row: bounds.bottom, column: bounds.right },
            )
          )
            focusWrapper();
        }),
    });
    const insertRow = (row: number, after: boolean) => {
      const track = content.table.rows[row];
      const group = content.table.groups.findIndex((item) =>
        item.rows.includes(track),
      );
      const index = content.table.groups[group].rows.indexOf(track);
      return command(
        after ? "Insert row below" : "Insert row above",
        after ? icons.rowBelow : icons.rowAbove,
        {
          kind: "insert-row",
          group,
          index: index + Number(after),
        },
      );
    };
    const move = (axis: "row" | "column", direction: -1 | 1) => {
      const rows = axis === "row";
      const first = rows ? bounds.top : bounds.left;
      const last = rows ? bounds.bottom : bounds.right;
      const size = rows ? content.rows : content.columns;
      const name = rows
        ? direction < 0
          ? "Move row up"
          : "Move row down"
        : direction < 0
          ? "Move column left"
          : "Move column right";
      const icon = rows
        ? direction < 0
          ? icons.up
          : icons.down
        : direction < 0
          ? icons.left
          : icons.right;
      return command(
        name,
        icon,
        { kind: "reorder", axis, first, last, destination: first + direction },
        first + direction < 0 || last + direction >= size,
      );
    };
    const submenu = (
      name: string,
      icon: string,
      ...groups: ContextMenuGroup[]
    ): ContextMenuItem => ({ label: label(name), icon, groups });
    const range = htmlTableGridSelection(view.state);
    const ownRange = range?.tableFrom === entry.table.syntax.from;
    return [
      [tableMenuButton(sizeButton, undefined, icons.resize)],
      [
        submenu(
          "Alignment",
          icons.alignment,
          alignmentButtons.slice(0, 3).map((button) => tableMenuButton(button)),
          alignmentButtons.slice(3).map((button) => tableMenuButton(button)),
        ),
        submenu(
          "Rows",
          icons.rows,
          [select("rows")],
          [
            insertRow(bounds.top, false),
            insertRow(bounds.bottom, true),
            command("Delete rows", icons.rows, {
              kind: "delete-rows",
              first: bounds.top,
              last: bounds.bottom,
            }),
          ],
          [move("row", -1), move("row", 1)],
        ),
        submenu(
          "Columns",
          icons.columns,
          [select("columns")],
          [
            command("Insert column left", icons.columnLeft, {
              kind: "insert-column",
              index: bounds.left,
            }),
            command("Insert column right", icons.columnRight, {
              kind: "insert-column",
              index: bounds.right + 1,
            }),
            command("Delete columns", icons.columns, {
              kind: "delete-columns",
              first: bounds.left,
              last: bounds.right,
            }),
          ],
          [move("column", -1), move("column", 1)],
        ),
        command("Merge cells", icons.merge, { kind: "merge" }, !ownRange),
        command(
          "Unmerge cells",
          icons.unmerge,
          { kind: "unmerge" },
          !canUnmerge(owner),
        ),
      ],
      [
        tableMenuButton(menu.source, undefined, icons.code),
        {
          label: label("Table properties"),
          icon: icons.options,
          run: () => guard(openParameters),
        },
      ],
      [tableMenuButton(deleteButton, undefined, icons.remove)],
    ];
  }

  const detachContext = attachTableContextMenu(view, grid.dom, {
    more: summary,
    captureFocus: () => {
      const focus = focused();
      if (!focus || htmlTableGridBounds(view.state)) return undefined;
      return () => { focusHtmlTable(view, target().table, focus.row, focus.column, focus.anchor, focus.head); };
    },
    address: (element) => {
      const cell = element.closest("th,td");
      const owner = target(),
        entry = owner.context.tables[owner.table];
      if (entry.kind !== "table") return null;
      return (
        entry.content.grid.anchors.find(
          ({ row, column }) =>
            grid.cell(row, column).dom.parentElement === cell,
        ) ?? null
      );
    },
    selected: () => {
      const focus = focused();
      return (
        focus &&
        (htmlTableGridBounds(view.state) ?? {
          top: focus.row,
          bottom: focus.row,
          left: focus.column,
          right: focus.column,
        })
      );
    },
    focusCell: ({ row, column }) =>
      selectHtmlTableCell(view, target(), row, column, 0, 0),
    currentCell: () => {
      const focus = focused();
      return focus && grid.cell(focus.row, focus.column).dom.parentElement;
    },
    groups: nativeGroups,
    show: (point) => {
      menu.openAt("more", summary, point);
      initialize();
      resetRangeFields();
      refresh();
      focusMore();
    },
    composing,
    onError,
  });
  dom.addEventListener("toggle", toggle);
  summary.addEventListener("click", openMore);
  menu.source.addEventListener("click", openSource);
  bar.addEventListener("keydown", keydown);
  sizeForm.addEventListener("submit", submitSize);
  document.addEventListener("focusin", focusin);
  document.addEventListener("compositionstart", compositionstart, true);
  document.addEventListener("compositionend", compositionend, true);
  grid.dom.prepend(bar);
  refresh();
  return {
    dom,
    refresh,
    update(update) {
      if (destroyed) return;
      format.update(update);
      textFormat.update(update);
      if (
        pending &&
        (update.transactions.some((tr) => !valid(tr.state, pending!)) ||
          !valid(update.state, pending))
      )
        cancel();
      else refresh();
    },
    destroy() {
      detachContext();
      menu.destroy();
      if (destroyed) return;
      const ticket = clearPending();
      destroyed = true;
      format.destroy();
      textFormat.destroy();
      dom.removeEventListener("toggle", toggle);
      summary.removeEventListener("click", openMore);
      menu.source.removeEventListener("click", openSource);
      bar.removeEventListener("keydown", keydown);
      sizeForm.removeEventListener("submit", submitSize);
      document.removeEventListener("focusin", focusin);
      document.removeEventListener("compositionstart", compositionstart, true);
      document.removeEventListener("compositionend", compositionend, true);
      bar.remove();
      if (ticket) commands.finish(ticket, false);
    },
  };
}
