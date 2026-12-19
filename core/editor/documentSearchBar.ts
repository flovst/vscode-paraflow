import { getL10nId } from "../utils/locale";
declare const searchIcons: Record<string, string>;

interface SearchLocalization {
  formatValue(id: string, args?: Record<string, number>): Promise<string>;
}

const searchBarCSS = String.raw`
.paraflow-document-search[hidden], .paraflow-document-search [hidden] {
  display: none;
}
.paraflow-document-search {
  width: 100%;
  height: 0;
  container-type: inline-size;
  box-sizing: border-box;
  font: menu;
  font-size: 12px;
  color: var(--paraflow-foreground, CanvasText);
  pointer-events: none;
}
.paraflow-document-search-box {
  position: absolute;
  inset-block-start: 4px;
  inset-inline-end: 8px;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 4px;
  width: min(calc(100% - 16px), 37em);
  min-width: 0;
  padding: 3px 4px;
  box-sizing: border-box;
  border: 1px solid color-mix(in srgb, currentColor 18%, transparent);
  border-radius: 6px;
  background: var(--paraflow-background, Canvas);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
  pointer-events: auto;
}
.paraflow-document-search[aria-hidden=true] .paraflow-document-search-box {
  pointer-events: none;
}
.paraflow-document-search-box:not(:has(> [data-search-replace-toggle]:not([hidden]))) {
  grid-template-columns: minmax(0, 1fr);
}
.paraflow-document-search-box > button[data-search-replace-toggle]:not([hidden]) {
  grid-area: 1 / 1;
  align-self: stretch;
  display: grid;
  place-items: center;
  width: 24px;
  height: auto;
  padding: 0;
}
.paraflow-document-search-box > [data-search-replace-toggle] .paraflow-search-icon {
  width: 17px;
  height: 17px;
}
.paraflow-document-search-box > [data-search-replace-toggle][aria-expanded=true] .paraflow-search-icon {
  mask-image: url("${searchIcons["chevron-down"]}");
}
.paraflow-document-search-rows {
  grid-column: -2 / -1;
  display: grid;
  grid-template-columns: minmax(0, 1fr) max-content;
  min-width: 0;
  gap: 3px;
}
.paraflow-document-search-row {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: subgrid;
  align-items: center;
  gap: 3px;
  min-width: 0;
}
.paraflow-document-search-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
}
.paraflow-document-search-field {
  display: flex;
  align-items: center;
  min-width: 0;
  padding-inline-end: 2px;
  border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
  border-radius: 4px;
  background: color-mix(in srgb, currentColor 6%, transparent);
}
.paraflow-document-search-field:focus-within {
  border-color: var(--paraflow-accent, Highlight);
}
.paraflow-document-search input {
  flex: 1;
  width: 0;
  min-width: 0;
  min-height: 23px;
  box-sizing: border-box;
  padding: 2px 5px;
  border: 0;
  font: inherit;
  color: inherit;
  background: transparent;
}
.paraflow-document-search input[type=search]::-webkit-search-cancel-button {
  display: none;
}
.paraflow-document-search button {
  min-width: 23px;
  min-height: 23px;
  padding: 0 4px;
  border: 0;
  border-radius: 4px;
  color: inherit;
  background: transparent;
  font: inherit;
  white-space: nowrap;
}
.paraflow-document-search button[data-icon] {
  display: grid;
  place-items: center;
  flex: none;
  width: 23px;
  height: 23px;
  padding: 0;
  font-size: 13px;
}
.paraflow-search-icon {
  width: 16px;
  height: 16px;
  background: currentColor;
  mask: var(--search-icon) center / contain no-repeat;
}
.paraflow-document-search button[name=word] {
  text-decoration: underline;
  text-underline-offset: 3px;
}
.paraflow-document-search button:disabled {
  opacity: 0.45;
}
.paraflow-document-search button:hover:not(:disabled),
.paraflow-document-search button[aria-pressed=true] {
  background: color-mix(in srgb, currentColor 10%, transparent);
}
.paraflow-document-search button[aria-pressed=true],
.paraflow-document-search button:focus-visible {
  outline: 1px solid var(--paraflow-accent, Highlight);
  outline-offset: -1px;
}
.paraflow-document-search input:focus {
  outline: none;
}
.paraflow-document-search [role=status] {
  box-sizing: border-box;
  width: clamp(5em, 20cqw, 9.5em);
  padding: 0 2px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  overflow: hidden;
  text-overflow: ellipsis;
}
.paraflow-document-search [role=status][data-search-error] {
  color: var(--accent-red, light-dark(#c72e0f, #f48771));
}
@container (max-width: 340px) {
  .paraflow-document-search .paraflow-document-search-box {
    inset-inline-end: 4px;
    width: calc(100% - 8px);
  }
  .paraflow-document-search [role=status] {
    width: 5em;
  }
  .paraflow-document-search .paraflow-document-search-actions {
    gap: 1px;
  }
  .paraflow-document-search button[data-icon]:not([data-search-replace-toggle]) {
    min-width: 19px;
    width: 19px;
  }
}
.cm-panels-top:has(> .paraflow-document-search) {
  position: absolute;
  inset: 0 0 auto;
  height: 0;
  z-index: 10;
  color: inherit;
  background: transparent;
  border-bottom: 0;
}
.paraflow-editor-search-leaving {
  position: absolute;
  inset: 0 0 auto;
  z-index: 10;
}
.paraflow-reading-search {
  position: sticky;
  top: 0;
  z-index: 10;
}
`;

export function createDocumentSearchBar(
  document: Document,
  onError: (error: unknown) => void,
) {
  const hostDocument =
    document.defaultView?.frameElement?.ownerDocument ?? document;
  const localization = (hostDocument as { l10n?: SearchLocalization }).l10n;
  const dom = document.createElement("div") as HTMLDivElement;
  dom.className = "paraflow-document-search";
  dom.setAttribute("role", "search");
  const style = document.createElement("style");
  style.textContent = searchBarCSS;
  const box = document.createElement("div");
  box.className = "paraflow-document-search-box";
  const rows = document.createElement("div");
  rows.className = "paraflow-document-search-rows";
  const row = document.createElement("div");
  row.className = "paraflow-document-search-row";
  const actions = document.createElement("div");
  actions.className = "paraflow-document-search-actions";
  dom.append(style, box);
  box.append(rows);
  rows.append(row);

  let destroyed = false;
  const translations = new WeakMap<HTMLElement, number>();
  function localize(
    element: HTMLElement,
    id: string,
    fallback: string,
    apply: (text: string) => void,
    args?: Record<string, number>,
  ): void {
    const messageId = getL10nId(id);
    const request = (translations.get(element) ?? 0) + 1;
    translations.set(element, request);
    apply(fallback);
    if (localization)
      void localization.formatValue(messageId, args).then(
        (text) => {
          if (!destroyed && translations.get(element) === request) apply(text);
        },
        (error: unknown) => {
          if (!destroyed) onError(error);
        },
      );
  }
  function button(id: string, fallback: string, icon?: string | HTMLElement) {
    const button = document.createElement("button");
    button.type = "button";
    if (icon) {
      button.append(icon);
      button.setAttribute("data-icon", "");
    }
    localize(button, id, fallback, (text) => {
      button.title = text;
      button.setAttribute("aria-label", text);
      if (!icon) button.textContent = text;
    });
    return button;
  }
  function textField(
    type: "search" | "text",
    id: string,
    fallback: string,
  ): HTMLInputElement {
    const field = document.createElement("input");
    field.type = type;
    field.autocomplete = "off";
    field.spellcheck = false;
    localize(field, id, fallback, (text) => {
      field.placeholder = text;
      field.setAttribute("aria-label", text);
    });
    return field;
  }
  function fieldGroup(...children: HTMLElement[]) {
    const field = document.createElement("div");
    field.className = "paraflow-document-search-field";
    field.append(...children);
    return field;
  }
  function toggle(
    name: string,
    id: string,
    fallback: string,
    icon: string | HTMLElement,
  ) {
    const control = button(id, fallback, icon);
    control.name = name;
    setPressed(control, false);
    control.addEventListener("click", () =>
      setPressed(control, !isPressed(control)),
    );
    return control;
  }

  function icon(name: string) {
    const element = document.createElement("span");
    element.className = "paraflow-search-icon";
    element.setAttribute("aria-hidden", "true");
    element.style.setProperty(
      "--search-icon",
      `url("${searchIcons[name]}")`,
    );
    return element;
  }

  const input = textField("search", "reading-search-label", "Find in note");
  const status = document.createElement("span");
  status.setAttribute("role", "status");
  const previous = button(
    "reading-search-previous",
    "Previous match",
    icon("arrow-up"),
  );
  const next = button("reading-search-next", "Next match", icon("arrow-down"));
  const close = button("reading-search-close", "Close find", icon("close"));
  const matchCase = toggle(
    "case",
    "editor-search-match-case",
    "Match case",
    "Aa",
  );
  const wholeWord = toggle(
    "word",
    "editor-search-whole-word",
    "Whole words",
    "ab",
  );
  const regexp = toggle(
    "re",
    "editor-search-regexp",
    "Regular expression",
    ".*",
  );
  row.append(fieldGroup(input, matchCase, wholeWord, regexp), actions);
  actions.append(status, previous, next, close);

  let lastStatus = "";
  function showResult(current: number, total: number, invalid = false): void {
    const empty = !input.value;
    const key = empty ? "" : invalid ? "invalid" : current + "/" + total;
    if (key === lastStatus && status.textContent) return;
    lastStatus = key;
    previous.disabled = next.disabled = total === 0;
    status.toggleAttribute(
      "data-search-error",
      !empty && (invalid || total === 0),
    );
    const id =
      !empty && invalid
        ? "editor-search-invalid-regexp"
        : empty || total === 0
          ? "editor-search-no-results"
          : "reading-search-status";
    const messageId = getL10nId(id);
    const args = empty || invalid || !total ? undefined : { current, total };
    status.setAttribute("data-l10n-id", messageId);
    if (args) status.setAttribute("data-l10n-args", JSON.stringify(args));
    else status.removeAttribute("data-l10n-args");
    const fallback =
      !empty && invalid
        ? "Invalid regular expression"
        : empty || total === 0
          ? "No results"
          : current + " of " + total;
    localize(
      status,
      id,
      fallback,
      (text) => {
        status.textContent = text;
        status.title = text;
      },
      args,
    );
  }

  function motionAllowed() {
    return (
      typeof box.animate === "function" &&
      !document.documentElement?.hasAttribute(
        "data-paraflow-no-search-motion",
      ) &&
      !document.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)")
        ?.matches
    );
  }
  const motion = [
    { opacity: 0, transform: "translateY(-5px)" },
    { opacity: 1, transform: "translateY(0)" },
  ];
  const duration = 120;

  return {
    dom,
    box,
    rows,
    row,
    actions,
    icon,
    input,
    status,
    previous,
    next,
    close,
    matchCase,
    wholeWord,
    regexp,
    button,
    textField,
    fieldGroup,
    toggle,
    showResult,
    reveal() {
      if (motionAllowed())
        box.animate(motion, { duration, easing: "ease-out" });
    },
    conceal(parent: HTMLElement, extraClass?: string) {
      if (!dom.isConnected || !parent.isConnected || !motionAllowed()) return;
      const snapshot = dom.cloneNode(true) as HTMLDivElement;
      if (extraClass) snapshot.classList.add(extraClass);
      snapshot.setAttribute("aria-hidden", "true");
      snapshot.inert = true;
      snapshot.removeAttribute("role");
      parent.insertBefore(snapshot, parent.firstChild);
      snapshot
        .querySelector(".paraflow-document-search-box")!
        .animate(motion, { duration, direction: "reverse", easing: "ease-in" })
        .addEventListener("finish", () => snapshot.remove(), { once: true });
    },
    destroy() {
      destroyed = true;
      dom.remove();
    },
  };
}

export function isPressed(button: HTMLButtonElement): boolean {
  return button.getAttribute("aria-pressed") === "true";
}

export function setPressed(button: HTMLButtonElement, pressed: boolean): void {
  button.setAttribute("aria-pressed", String(pressed));
}
