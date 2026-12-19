import type { EditorView, ViewUpdate } from "@codemirror/view";
import { htmlTableFocus, htmlTableGridSelection } from "./htmlState";
import {
  planHtmlTableTextFormat,
  type HtmlTextFormatAction,
  type HtmlTextFormatProperty,
  type HtmlTextFormatMark,
} from "./htmlTextFormat";
import { createHtmlTableFormatPreview } from "./htmlFormatPreview";
import type { HtmlTableTarget } from "./htmlTransaction";
import {
  createHtmlFormatPending,
  type HtmlFormatPendingHost,
} from "./htmlFormatPending";

export interface HtmlTextFormatHost extends HtmlFormatPendingHost {
  mergePending(): boolean;
  apply(target: HtmlTableTarget, action: HtmlTextFormatAction): void;
}

export interface HtmlTextFormatControls {
  readonly pending: boolean;
  refresh(): void;
  cancel(focus?: boolean): boolean;
  update(update: ViewUpdate): void;
  destroy(): void;
}

export function createHtmlTextFormatControls(
  view: EditorView,
  toolbar: HTMLDetailsElement,
  panel: HTMLElement,
  target: () => HtmlTableTarget,
  host: HtmlTextFormatHost,
): HtmlTextFormatControls {
  const document = toolbar.ownerDocument!,
    dom = document.createElement("div"),
    heading = document.createElement("p"),
    preview = document.createElement("div");
  heading.textContent = "Text format";
  const help = document.createElement("p");
  help.textContent =
    "Changes inline formatting of selected text. Cell and paragraph formatting is retained.";
  dom.append(heading, help);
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
  const operation = select("Text format operation", [
      ["add-mark", "Add mark"],
      ["remove-mark", "Remove mark"],
      ["set-style", "Set style"],
      ["remove-style", "Remove style"],
      ["reset-inline", "Reset inline"],
    ]),
    mark = select(
      "Text mark",
      [
        "bold",
        "italic",
        "underline",
        "strikethrough",
        "highlight",
        "code",
        "subscript",
        "superscript",
      ].map((value) => [value, value]),
    ),
    property = select(
      "Text style property",
      [
        "font-weight",
        "font-style",
        "font-size",
        "color",
        "background-color",
      ].map((value) => [value, value]),
    ),
    value = document.createElement("input"),
    button = document.createElement("button");
  property.value = "color";
  value.type = "text";
  value.value = "red";
  label("Text style value", value);
  button.type = "button";
  button.textContent = "Preview text format";
  dom.append(button, preview);
  panel.append(dom);
  const pending = createHtmlFormatPending(
    view,
    toolbar,
    target,
    preview,
    host,
    {
      apply: "Apply text format",
      cancel: "Cancel text format",
      cancelled: "Text format cancelled.",
    },
  );
  function textFocus() {
    const owner = target(),
      entry = owner.context.tables[owner.table],
      focus = htmlTableFocus(view.state);
    return entry.kind === "table" &&
      !htmlTableGridSelection(view.state) &&
      focus?.tableFrom === entry.table.syntax.from &&
      focus.anchor !== focus.head
      ? focus
      : null;
  }
  function action(): HtmlTextFormatAction {
    if (operation.value === "reset-inline") return { kind: "reset-inline" };
    if (operation.value === "set-style")
      return {
        kind: "set-style",
        property: property.value as HtmlTextFormatProperty,
        value: value.value,
      };
    if (operation.value === "remove-style")
      return {
        kind: "remove-style",
        property: property.value as HtmlTextFormatProperty,
      };
    return {
      kind: operation.value as "add-mark" | "remove-mark",
      mark: mark.value as HtmlTextFormatMark,
    };
  }
  function refresh() {
    if (destroyed) return;
    const blocked = host.mergePending(),
      marking =
        operation.value === "add-mark" || operation.value === "remove-mark",
      styling =
        operation.value === "set-style" || operation.value === "remove-style";
    operation.disabled = blocked;
    mark.disabled = blocked || !marking;
    property.disabled = blocked || !styling;
    value.disabled = blocked || operation.value !== "set-style";
    button.disabled =
      blocked || pending.pending || !host.available() || !textFocus();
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
        focus = textFocus();
      if (entry.kind !== "table" || !focus) return;
      const format = action();
      const plan = planHtmlTableTextFormat(
        entry.content,
        owner.context.resources,
        focus.row,
        focus.column,
        focus.anchor,
        focus.head,
        format,
      );
      if (plan.kind !== "change") {
        host.status(
          plan.kind === "noop"
            ? "No text format change."
            : `Text format rejected: ${plan.reason}`,
        );
        return;
      }
      pending.show(
        owner,
        createHtmlTableFormatPreview(document, plan.content, {
          title: "Text format preview",
          className: "paraflow-html-text-format-preview",
        }),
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
  for (const field of [operation, mark, property, value]) {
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
