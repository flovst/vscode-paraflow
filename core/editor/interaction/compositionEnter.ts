import { type Extension } from "@codemirror/state";
import { ViewPlugin } from "@codemirror/view";

export function createCompositionEnterExtension(): Extension {
  return ViewPlugin.define((view) => {
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || !event.isComposing) return;
      for (
        let node = event.target as Node | null;
        node;
        node = node.parentNode
      ) {
        if (node === view.contentDOM) {
          // CM only ignores composition after a DOM change. Keep the IME's
          // confirmation key out of its keymaps without canceling the browser.
          event.stopImmediatePropagation();
          return;
        }
        if (node.nodeType !== 1) continue;
        const element = node as Element;
        if (
          /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName) ||
          element.hasAttribute("contenteditable")
        ) {
          return;
        }
      }
    };
    view.contentDOM.addEventListener("keydown", keydown, true);
    return {
      destroy() {
        view.contentDOM.removeEventListener("keydown", keydown, true);
      },
    };
  });
}
