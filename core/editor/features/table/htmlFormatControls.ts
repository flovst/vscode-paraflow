import type { EditorView, ViewUpdate } from "@codemirror/view";
import { closeHtmlTableSelection } from "./htmlGrid";
import {
  htmlTableFocus,
  htmlTableGridBounds,
  htmlTableGridSelection,
} from "./htmlState";
import {
  planHtmlTableFormat,
  type HtmlTableFormatAction,
  type HtmlTableFormatProperty,
} from "./htmlFormat";
import { createHtmlTableFormatPreview } from "./htmlFormatPreview";
import type { HtmlTableTarget } from "./htmlTransaction";
import {
  createHtmlFormatPending,
  type HtmlFormatPendingHost,
} from "./htmlFormatPending";

export interface HtmlTableFormatHost extends HtmlFormatPendingHost {
  mergePending(): boolean;
  apply(target: HtmlTableTarget, action: HtmlTableFormatAction): void;
}

export interface HtmlTableFormatControls {
  readonly pending: boolean;
  refresh(): void;
  cancel(focus?: boolean): boolean;
  update(update: ViewUpdate): void;
  destroy(): void;
}

export function createHtmlTableFormatControls(
  view: EditorView,
  toolbar: HTMLDetailsElement,
  panel: HTMLElement,
  target: () => HtmlTableTarget,
  host: HtmlTableFormatHost,
): HtmlTableFormatControls {
  const document = toolbar.ownerDocument!,
    dom = document.createElement("div"),
    heading = document.createElement("p"),
    preview = document.createElement("div");
  heading.textContent = "Whole-cell format";
  dom.append(heading);
  let destroyed = false;
  function guard(action: () => void) {
    try {
      action();
    } catch (error) {
      host.onError(error);
    }
  }
  function label(name: string, field: HTMLElement) {
    const label = document.createElement("label");
    label.append(document.createTextNode(name), field);
    dom.append(label);
  }
  function select(
    name: string,
    options: readonly (readonly [string, string])[],
  ) {
    const field = document.createElement("select");
    for (const [value, text] of options) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = text;
      field.append(option);
    }
    label(name, field);
    return field;
  }
  const operation = select("Format operation", [
      ["style", "Style"],
      ["reset-styles", "Reset styles"],
      ["role", "Cell role"],
    ]),
    property = select(
      "Style property",
      [
        "text-align",
        "vertical-align",
        "font-weight",
        "font-style",
        "text-decoration-line",
        "font-size",
        "color",
        "background-color",
        "white-space",
      ].map((value) => [value, value]),
    ),
    value = document.createElement("input"),
    remove = document.createElement("input");
  value.type = "text";
  value.value = "left";
  label("Style value", value);
  remove.type = "checkbox";
  label("Remove property", remove);
  const role = select("Cell role", [
      ["td", "td"],
      ["th", "th"],
    ]),
    button = document.createElement("button");
  button.type = "button";
  button.textContent = "Preview format";
  dom.append(button, preview);
  panel.append(dom);
  const pending = createHtmlFormatPending(
    view,
    toolbar,
    target,
    preview,
    host,
    {
      apply: "Apply format",
      cancel: "Cancel format",
      cancelled: "Format cancelled.",
    },
  );
  function rectangle() {
    const owner = target(),
      entry = owner.context.tables[owner.table];
    if (entry.kind !== "table") return null;
    const from = entry.table.syntax.from,
      range = htmlTableGridSelection(view.state),
      focus = htmlTableFocus(view.state);
    return range?.tableFrom === from
      ? htmlTableGridBounds(view.state)
      : focus?.tableFrom === from
        ? closeHtmlTableSelection(entry.content.grid, {
            top: focus.row,
            left: focus.column,
            bottom: focus.row,
            right: focus.column,
          })
        : null;
  }
  function action(): HtmlTableFormatAction {
    if (operation.value === "reset-styles") return { kind: "reset-styles" };
    if (operation.value === "role")
      return { kind: "role", role: role.value as "td" | "th" };
    return {
      kind: "style",
      property: property.value as HtmlTableFormatProperty,
      value: remove.checked ? null : value.value,
    };
  }
  function refresh() {
    if (destroyed) return;
    const blocked = host.mergePending(),
      style = operation.value === "style";
    operation.disabled = blocked;
    property.disabled = remove.disabled = blocked || !style;
    value.disabled = blocked || !style || remove.checked;
    role.disabled = blocked || operation.value !== "role";
    button.disabled =
      blocked || pending.pending || !host.available() || !rectangle();
  }
  button.addEventListener("click", () =>
    guard(() => {
      if (
        destroyed ||
        !toolbar.isConnected ||
        !toolbar.open ||
        button.disabled ||
        pending.pending ||
        host.mergePending() ||
        !host.available()
      )
        return;
      const owner = target(),
        entry = owner.context.tables[owner.table],
        bounds = rectangle();
      if (entry.kind !== "table" || !bounds) return;
      const format = action();
      let plan;
      try {
        plan = planHtmlTableFormat(
          entry.content,
          owner.context.resources,
          bounds,
          format,
        );
      } catch (error) {
        if (
          !(error instanceof RangeError) ||
          format.kind !== "style" ||
          format.value === null
        )
          throw error;
        host.status(error.message);
        return;
      }
      if (plan.kind !== "change") {
        host.status(
          plan.kind === "noop"
            ? "No format change."
            : `Format rejected: ${plan.reason}`,
        );
        return;
      }
      pending.show(
        owner,
        createHtmlTableFormatPreview(document, plan.content),
        () => host.apply(owner, format),
      );
    }),
  );
  function parameter() {
    guard(() => {
      if (destroyed) return;
      pending.cancel();
      host.changed();
    });
  }
  for (const field of [operation, property, value, remove, role]) {
    field.addEventListener("input", parameter);
    field.addEventListener("change", parameter);
  }
  return {
    get pending() {
      return pending.pending;
    },
    refresh,
    cancel: pending.cancel,
    update: pending.update,
    destroy() {
      destroyed = true;
      pending.destroy();
      dom.remove();
    },
  };
}
