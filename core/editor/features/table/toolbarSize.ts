import { tableLabel } from "./labels";

const gridSize = 10;

export function createTableSizeChooser(
  document: Document,
  limits: { columns: number; rows: number },
) {
  const form = document.createElement("form");
  form.className = "paraflow-table-action-group";
  form.setAttribute("role", "dialog");
  form.setAttribute("aria-label", tableLabel(document, "Table size"));
  const fields = document.createElement("div");
  fields.className = "paraflow-table-size-inputs";
  const columns = dimension("Columns", limits.columns);
  const rows = dimension("Rows", limits.rows);
  const separator = document.createElement("span");
  separator.textContent = "×";
  separator.setAttribute("aria-hidden", "true");
  fields.append(columns, separator, rows);
  fields.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    form.requestSubmit();
  });
  form.append(fields);
  let mounted: ReturnType<typeof mountSizeGrid> | undefined;
  return {
    form,
    columns,
    rows,
    mount() {
      mounted ??= mountSizeGrid(document, form, columns, rows);
    },
    refresh() {
      mounted?.refresh();
    },
  };

  function dimension(name: string, limit: number) {
    const input = document.createElement("input");
    input.type = "number";
    input.min = "1";
    input.max = String(limit);
    input.step = "1";
    input.required = true;
    input.setAttribute("aria-label", tableLabel(document, name));
    input.title = tableLabel(document, "Press Enter to apply");
    return input;
  }
}

function mountSizeGrid(
  document: Document,
  form: HTMLFormElement,
  columns: HTMLInputElement,
  rows: HTMLInputElement,
) {
  const chooser = document.createElement("div");
  chooser.className = "paraflow-table-size-chooser";
  const grid = document.createElement("div");
  grid.className = "paraflow-table-size-grid";
  grid.setAttribute("role", "grid");
  const chooserLabel = tableLabel(document, "Choose table dimensions");
  grid.setAttribute("aria-label", chooserLabel);
  const chinese = chooserLabel !== "Choose table dimensions";
  chooser.append(grid);
  form.prepend(chooser);

  const buttons: HTMLButtonElement[][] = [];
  let current = { row: 0, column: 0 };
  let tabStop: HTMLButtonElement;
  let disabled: boolean | undefined;
  for (let row = 1; row <= gridSize; row++) {
    const line = document.createElement("div");
    line.setAttribute("role", "row");
    grid.append(line);
    const lineButtons: HTMLButtonElement[] = [];
    for (let column = 1; column <= gridSize; column++) {
      const cell = document.createElement("div");
      cell.setAttribute("role", "gridcell");
      const button = document.createElement("button");
      button.type = "button";
      button.tabIndex = -1;
      button.dataset.tableSizeRows = String(row);
      button.dataset.tableSizeColumns = String(column);
      button.title = `${column} × ${row}`;
      button.setAttribute(
        "aria-label",
        chinese ? `${column} 列，${row} 行` : `${column} columns, ${row} rows`,
      );
      cell.append(button);
      line.append(cell);
      lineButtons.push(button);
    }
    buttons.push(lineButtons);
  }
  tabStop = buttons[0][0];
  tabStop.tabIndex = 0;
  const allButtons = buttons.flat();
  const target = (event: Event) => {
    const element = event.target as HTMLButtonElement | null;
    return element?.tagName === "BUTTON" ? element : null;
  };
  const withinGrid = (value: number) =>
    Math.max(1, Math.min(gridSize, Math.trunc(value)));
  function show(row: number, column: number, preview = false) {
    grid.toggleAttribute("data-table-size-preview", preview);
    for (const button of allButtons) {
      button.toggleAttribute(
        "data-table-size-highlighted",
        Number(button.dataset.tableSizeRows) <= row &&
          Number(button.dataset.tableSizeColumns) <= column,
      );
    }
  }
  function highlight(button: HTMLButtonElement) {
    show(
      Number(button.dataset.tableSizeRows),
      Number(button.dataset.tableSizeColumns),
      true,
    );
  }
  function moveTabStop(button: HTMLButtonElement) {
    tabStop.tabIndex = -1;
    button.tabIndex = 0;
    tabStop = button;
  }
  function refresh() {
    const nextDisabled = columns.disabled || rows.disabled;
    if (nextDisabled !== disabled) {
      disabled = nextDisabled;
      for (const button of allButtons) button.disabled = disabled;
    }
    const row = Number(rows.value);
    const column = Number(columns.value);
    if (row === current.row && column === current.column) return;
    current = { row, column };
    moveTabStop(buttons[withinGrid(row) - 1][withinGrid(column) - 1]);
    show(row, column);
  }
  grid.addEventListener("pointerover", (event) => {
    const button = target(event);
    if (button && !button.disabled) highlight(button);
  });
  grid.addEventListener("pointerleave", () => {
    if (grid.contains(document.activeElement)) highlight(tabStop);
    else show(current.row, current.column);
  });
  grid.addEventListener("focusin", (event: Event) => {
    const button = target(event);
    if (!button) return;
    moveTabStop(button);
    highlight(button);
  });
  grid.addEventListener("focusout", (event: FocusEvent) => {
    const next = event.relatedTarget as Node | null;
    if (next && grid.contains(next)) return;
    moveTabStop(
      buttons[withinGrid(current.row) - 1][withinGrid(current.column) - 1],
    );
    show(current.row, current.column);
  });
  const directions = new Map([
    ["ArrowUp", [-1, 0]],
    ["ArrowDown", [1, 0]],
    ["ArrowLeft", [0, -1]],
    ["ArrowRight", [0, 1]],
  ]);
  grid.addEventListener("keydown", (event: KeyboardEvent) => {
    const button = target(event);
    const direction = directions.get(event.key);
    if (!button || !direction) return;
    event.preventDefault();
    event.stopPropagation();
    const row = withinGrid(Number(button.dataset.tableSizeRows) + direction[0]);
    const column = withinGrid(
      Number(button.dataset.tableSizeColumns) + direction[1],
    );
    buttons[row - 1][column - 1].focus();
  });
  grid.addEventListener("click", (event) => {
    const button = target(event);
    if (!button || button.disabled) return;
    columns.value = button.dataset.tableSizeColumns!;
    rows.value = button.dataset.tableSizeRows!;
    refresh();
    form.requestSubmit();
  });
  form.addEventListener("input", refresh);
  refresh();
  return { refresh };
}
