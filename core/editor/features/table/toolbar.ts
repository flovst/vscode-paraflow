import type { EditorView, ViewUpdate } from "@codemirror/view";
import {
  contextMenuIcons as icons,
  type ContextMenuGroup,
  type ContextMenuItem,
} from "../../interaction/contextMenu";
import {
  tableActionGroups,
  refreshTableAction,
  runTableControlAction,
  type TableControlAction,
} from "./actionControls";
import { createTableConversionControls } from "./conversionControls";
import { runTableVerticalAlignment } from "./conversionTransaction";
import { focusConvertedTableWrapper } from "./conversionView";
import {
  attachTableContextMenu,
  tableMenuButton,
  tableMenuNavigation,
} from "./contextMenu";
import { addTableMenu } from "./menuTrigger";
import { tableLabel } from "./labels";
import { tableFocus, tableGridBounds } from "./state";
import { focusMarkdownTable } from "./presentation";
import { createTableSizeChooser } from "./toolbarSize";
import { createTableWrapControl } from "./wrapControl";
import type { TableWrapPreference } from "./wrapPreference";
import {
  runTableAction,
  selectTableCell,
  type TableTarget,
} from "./transaction";

export function createTableToolbar(
  view: EditorView,
  wrapper: HTMLElement,
  target: () => TableTarget,
  onError: (error: unknown) => void,
  onComplete: () => void,
  tableAutoWrap?: TableWrapPreference,
): {
  bar: HTMLDivElement;
  refresh(): void;
  update(update: ViewUpdate): void;
  destroy(): void;
} {
  const document = wrapper.ownerDocument!;
  const label = (value: string) => tableLabel(document, value);
  const dom = document.createElement("details");
  dom.className = "paraflow-table-actions";
  dom.contentEditable = "false";
  const menu = addTableMenu(dom, "Markdown", {
    owner: wrapper,
    anchor: () => wrapper.querySelector("table")!,
    onToggle: syncMore,
  });
  const { summary, bar } = menu;
  const more = menu.part("more");
  const size = menu.part("size");
  const source = menu.part("source");
  const sizeButton = menu.button(menu.leading, "Resize table", "size");
  sizeButton.setAttribute("aria-haspopup", "dialog");
  sizeButton.setAttribute("aria-expanded", "false");
  sizeButton.dataset.tablePanelButton = "";
  sizeButton.addEventListener("click", () =>
    guard(() => {
      activate();
      const table = target().model.tables[target().table];
      columns.value = String(table.alignments.length);
      rows.value = String(table.rows.length);
      chooser.mount();
      chooser.refresh();
      menu.select("size", sizeButton);
      if (dom.open) columns.focus({ preventScroll: true });
    }),
  );
  const alignment = menu.alignments("Horizontal column alignment");
  const vertical = menu.alignments("Vertical column alignment");
  const verticalButtons = new Map<
    HTMLButtonElement,
    "top" | "middle" | "bottom"
  >();
  for (const [label, value] of [
    ["Align top", "top"],
    ["Align middle", "middle"],
    ["Align bottom", "bottom"],
  ] as const)
    verticalButtons.set(menu.button(vertical, label, value), value);
  const buttons = new Map<HTMLButtonElement, TableControlAction>();
  const actionGroups = new Map<string, HTMLButtonElement[]>();
  let composing = false;
  const wrap =
    tableAutoWrap &&
    createTableWrapControl(document, tableAutoWrap, true, onError, () => {
      dom.open = false;
      if (
        !wrapper.contains(document.activeElement) ||
        !document.activeElement?.classList.contains(
          "paraflow-table-cell-input",
        )
      )
        onComplete();
    });
  if (wrap) more.append(wrap.dom);
  const group = (
    label: string,
    actions: readonly (readonly [string, string, TableControlAction])[],
  ) => {
    const menuButtons: HTMLButtonElement[] = [];
    actionGroups.set(label, menuButtons);
    const container = document.createElement("div");
    container.className = "paraflow-table-action-group";
    container.setAttribute("role", "group");
    container.setAttribute("aria-label", tableLabel(document, label));
    const makeButton = (title: string, action: TableControlAction) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = tableLabel(document, title);
      button.setAttribute("aria-label", button.textContent);
      button.setAttribute(
        "role",
        action.kind === "align" ? "menuitemcheckbox" : "menuitem",
      );
      buttons.set(button, action);
      return button;
    };
    for (const [, title, action] of actions) {
      if (action.kind === "align") {
        if (action.alignment === "default")
          throw new Error("Unexpected table alignment control");
        buttons.set(menu.button(alignment, title, action.alignment), action);
      } else if (action.kind === "delete-table") {
        buttons.set(menu.button(menu.trailing, title, "delete"), action);
      }
      const button = makeButton(title, action);
      menuButtons.push(button);
      container.append(button);
    }
    more.append(container);
  };
  for (const [label, actions] of tableActionGroups) group(label, actions);
  const chooser = createTableSizeChooser(document, {
    columns: 100,
    rows: 1001,
  });
  const { form, columns, rows } = chooser;
  const notice = document.createElement("div");
  notice.setAttribute("role", "status");
  size.append(form);
  menu.panel.append(notice);
  notice.className = "paraflow-table-toolbar-status";
  const guard = (action: () => void) => {
    try {
      action();
    } catch (error) {
      onError(error);
    }
  };
  const conversion = createTableConversionControls(
    view,
    dom,
    source,
    () => ({ kind: "markdown", target: target() }),
    {
      composing: () => composing,
      status: (message) => {
        notice.textContent = message;
        menu.position();
      },
      close: menu.close,
      onError,
    },
  );
  let refreshTarget = target();
  const refresh = () => {
    wrap?.refresh(composing);
    const owner = target(),
      table = owner.model.tables[owner.table];
    const focus = tableFocus(view.state);
    const own = focus?.tableFrom === table.syntax.from;
    if (
      dom.open &&
      (owner.model !== refreshTarget.model ||
        owner.table !== refreshTarget.table)
    ) {
      dom.open = false;
      syncMore();
    }
    refreshTarget = owner;
    for (const input of [columns, rows])
      input.disabled =
        view.state.readOnly || view.composing || composing || !own;
    sizeButton.disabled = view.state.readOnly || view.composing || composing;
    chooser.refresh();
    for (const button of verticalButtons.keys())
      button.disabled = view.state.readOnly || view.composing || composing;
    for (const [button, action] of buttons)
      refreshTableAction(
        button,
        action,
        view,
        owner,
        view.composing || composing,
      );
    conversion.refresh();
  };
  function activate() {
    const owner = target();
    if (
      !composing &&
      tableFocus(view.state)?.tableFrom !==
        owner.model.tables[owner.table].syntax.from
    )
      selectTableCell(view, owner, 0, 0, 0, 0);
    refresh();
  }
  const address = (element: Element) => {
    const slot = element.closest("th,td");
    const rows = [...wrapper.querySelector("table")!.rows];
    const row = rows.findIndex((row) => [...row.children].includes(slot!));
    return row < 0
      ? null
      : { row, column: [...rows[row].children].indexOf(slot!) };
  };
  const current = () => {
    const focus = tableFocus(view.state);
    const table = target().model.tables[target().table];
    return focus?.tableFrom === table.syntax.from ? focus : null;
  };
  const detachContext = attachTableContextMenu(view, wrapper, {
    more: summary,
    address,
    captureFocus: () => {
      const focus = current();
      if (!focus || tableGridBounds(view.state)) return undefined;
      return () => { focusMarkdownTable(view, target().table, focus.row, focus.column, focus.anchor, focus.head); };
    },
    selected: () => {
      const focus = current();
      return (
        focus &&
        (tableGridBounds(view.state) ?? {
          top: focus.row,
          bottom: focus.row,
          left: focus.column,
          right: focus.column,
        })
      );
    },
    focusCell: ({ row, column }) =>
      selectTableCell(view, target(), row, column, 0, 0),
    currentCell: () => {
      const focus = current();
      return (
        focus &&
        (wrapper.querySelector("table")!.rows[focus.row] as HTMLTableRowElement)
          .cells[focus.column]
      );
    },
    groups: () => {
      refresh();
      const command = (button: HTMLButtonElement, icon?: string) =>
        tableMenuButton(button, () => guard(() => runControl(button)), icon);
      const actions = (name: string) =>
        actionGroups.get(name)!.map((button) => {
          const action = buttons.get(button)!;
          let icon: string | undefined;
          switch (action.kind) {
            case "select-tracks":
              icon = action.axis === "rows" ? icons.rows : icons.columns;
              break;
            case "insert-row":
              icon = action.side === "before" ? icons.rowAbove : icons.rowBelow;
              break;
            case "insert-column":
              icon =
                action.side === "before" ? icons.columnLeft : icons.columnRight;
              break;
            case "delete-rows":
              icon = icons.rows;
              break;
            case "delete-columns":
              icon = icons.columns;
              break;
            case "delete-table":
              icon = icons.remove;
              break;
            case "move":
              icon =
                action.axis === "row"
                  ? action.direction < 0
                    ? icons.up
                    : icons.down
                  : action.direction < 0
                    ? icons.left
                    : icons.right;
              break;
            case "copy-source":
              icon = icons.copy;
              break;
            case "format-source":
              icon = icons.code;
              break;
          }
          return command(button, icon);
        });
      const submenu = (
        title: string,
        icon: string,
        ...groups: ContextMenuGroup[]
      ): ContextMenuItem => ({ label: label(title), icon, groups });
      return [
        [
          tableMenuButton(sizeButton, undefined, icons.resize),
          ...(wrap ? [tableMenuButton(wrap.dom as HTMLButtonElement)] : []),
        ],
        [
          submenu(
            "Alignment",
            icons.alignment,
            actions("Alignment"),
            [...verticalButtons.keys()].map((button) => command(button)),
          ),
          submenu("Rows", icons.rows, actions("Rows")),
          submenu("Columns", icons.columns, actions("Columns")),
          submenu("Source", icons.code, [
            ...actions("Source"),
            tableMenuButton(menu.source, undefined, icons.code),
          ]),
        ],
        actions("Table"),
      ];
    },
    show: (point) => {
      menu.openAt("more", summary, point);
      syncMore();
      more
        .querySelector<HTMLButtonElement>("button:not(:disabled)")
        ?.focus({ preventScroll: true });
    },
    composing: () => composing,
    onError,
  });
  function syncMore() {
    const open = dom.open && !more.hidden;
    if (open || (dom.open && !source.hidden)) {
      menu.panel.setAttribute("role", "menu");
      menu.panel.setAttribute(
        "aria-label",
        label(open ? "Table actions" : "Table source format"),
      );
    } else {
      menu.panel.removeAttribute("role");
      menu.panel.removeAttribute("aria-label");
    }
  }
  function runControl(button: HTMLButtonElement) {
    activate();
    if (view.composing || composing || button.disabled) return;
    const alignment = verticalButtons.get(button);
    if (alignment) {
      const result = runTableVerticalAlignment(
        view,
        { kind: "markdown", target: target() },
        alignment,
      );
      if (result.kind === "applied") {
        dom.open = false;
        focusConvertedTableWrapper(view, onError);
      } else if (result.kind === "rejected") {
        notice.textContent = result.reason;
        menu.openAt("more", summary);
        syncMore();
      }
      return;
    }
    const action = buttons.get(button)!;
    if (runTableControlAction(view, target(), action)) {
      dom.open = false;
      syncMore();
      if (action.kind === "select-tracks") {
        wrapper.focus({ preventScroll: true });
        document.getSelection()?.removeAllRanges();
      } else onComplete();
    }
  }
  const click = (event: MouseEvent) =>
    guard(() => {
      const element = event.target as Element;
      const button = element.closest("button") as HTMLButtonElement | null;
      if (summary.contains(element) || menu.source.contains(element))
        activate();
      syncMore();
      if (menu.source.contains(element) && dom.open && !source.hidden) {
        notice.textContent = "";
        if (!conversion.button.disabled)
          conversion.button.focus({ preventScroll: true });
      }
      if (summary.contains(element) && dom.open)
        more
          .querySelector<HTMLButtonElement>("button:not(:disabled)")
          ?.focus({ preventScroll: true });
      if (!button || (!buttons.has(button) && !verticalButtons.has(button)))
        return;
      event.preventDefault();
      event.stopPropagation();
      runControl(button);
    });
  const keydown = (event: KeyboardEvent) => {
    if (dom.open && (!more.hidden || !source.hidden)) {
      if (event.key === "Tab") {
        dom.open = false;
        syncMore();
        return;
      }
      tableMenuNavigation(event, menu.panel);
    }
    if (
      !dom.open ||
      event.key !== "Escape" ||
      event.defaultPrevented ||
      event.isComposing
    )
      return;
    dom.open = false;
    syncMore();
    onComplete();
    event.preventDefault();
    event.stopPropagation();
  };
  const start = () => {
    composing = true;
    dom.open = false;
    syncMore();
    refresh();
  };
  const end = () => {
    composing = false;
    refresh();
  };
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (columns.disabled || view.composing || composing) return;
    notice.textContent = "";
    try {
      if (
        runTableAction(view, target(), {
          kind: "resize",
          columns: columns.valueAsNumber,
          bodyRows: rows.valueAsNumber - 1,
        })
      ) {
        dom.open = false;
        onComplete();
      } else
        notice.textContent =
          "Size change not applied. Return to the table and try again.";
    } catch (error) {
      if (error instanceof RangeError) notice.textContent = error.message;
      else onError(error);
    }
  };
  bar.addEventListener("click", click);
  bar.addEventListener("keydown", keydown);
  dom.addEventListener("toggle", syncMore);
  form.addEventListener("submit", submit);
  wrapper.addEventListener("compositionstart", start, true);
  wrapper.addEventListener("compositionend", end, true);
  refresh();
  return {
    bar,
    refresh,
    update: refresh,
    destroy() {
      detachContext();
      menu.destroy();
      wrap?.destroy();
      bar.removeEventListener("click", click);
      bar.removeEventListener("keydown", keydown);
      dom.removeEventListener("toggle", syncMore);
      form.removeEventListener("submit", submit);
      wrapper.removeEventListener("compositionstart", start, true);
      wrapper.removeEventListener("compositionend", end, true);
      bar.remove();
    },
  };
}
