import type { TableWrapPreference } from "./wrapPreference";
import { tableLabel } from "./labels";

export function createTableWrapControl(
  document: Document,
  preference: TableWrapPreference,
  menu: boolean,
  onError: (error: unknown) => void,
  onComplete: () => void,
) {
  const dom = document.createElement(menu ? "button" : "label");
  const input = menu
    ? (dom as HTMLButtonElement)
    : document.createElement("input");
  input.type = menu ? "button" : "checkbox";
  const title = tableLabel(document, "Table auto wrap");
  input.setAttribute("aria-label", title);
  if (menu) {
    input.setAttribute("role", "menuitemcheckbox");
    input.tabIndex = -1;
  } else dom.append(input);
  dom.append(title);
  let alive = true,
    pending = false,
    composing = false;
  const refresh = (next = composing) => {
    composing = next;
    input.disabled = composing || pending;
    if (menu) input.setAttribute("aria-checked", String(preference.get()));
    else (input as HTMLInputElement).checked = preference.get();
  };
  const click = (event: Event) => {
    event.stopPropagation();
    if (input.disabled) return;
    pending = true;
    const active = document.activeElement;
    const value = !preference.get();
    refresh();
    void preference
      .set(value)
      .then(() => {
        if (alive && document.activeElement === active) onComplete();
      })
      .catch(onError)
      .finally(() => {
        pending = false;
        if (alive) refresh();
      });
  };
  input.addEventListener("click", click);
  const unsubscribe = preference.subscribe(() => refresh());
  refresh();
  return {
    dom,
    refresh,
    destroy() {
      alive = false;
      unsubscribe();
      input.removeEventListener("click", click);
      dom.remove();
    },
  };
}
