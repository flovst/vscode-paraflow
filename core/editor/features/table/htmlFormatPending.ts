import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { htmlTableContext } from "./htmlContext";
import { htmlTableFocus, htmlTableGridSelection } from "./htmlState";
import type { HtmlTableTarget } from "./htmlTransaction";
import {
  createPreviewPending,
  type PreviewPendingHost,
} from "./previewPending";

export interface HtmlFormatPendingHost extends PreviewPendingHost {
  available(): boolean;
}

export function createHtmlFormatPending(
  view: EditorView,
  toolbar: HTMLDetailsElement,
  target: () => HtmlTableTarget,
  preview: HTMLElement,
  host: HtmlFormatPendingHost,
  labels: { apply: string; cancel: string; cancelled: string },
) {
  type Snapshot = {
    target: HtmlTableTarget;
    doc: EditorState["doc"];
    selection: EditorState["selection"];
    focus: ReturnType<typeof htmlTableFocus>;
    range: ReturnType<typeof htmlTableGridSelection>;
  };
  const lifetime = createPreviewPending<Snapshot>(
    toolbar,
    preview,
    host,
    labels,
    (state, snapshot) => {
      const owner = target();
      return (
        host.available() &&
        !state.readOnly &&
        owner.context === snapshot.target.context &&
        owner.table === snapshot.target.table &&
        htmlTableContext(state) === snapshot.target.context &&
        state.doc === snapshot.doc &&
        state.selection === snapshot.selection &&
        htmlTableFocus(state) === snapshot.focus &&
        htmlTableGridSelection(state) === snapshot.range
      );
    },
    () => view.state,
  );
  return {
    ...lifetime,
    get pending() {
      return lifetime.pending;
    },
    show(owner: HtmlTableTarget, display: HTMLElement, onApply: () => void) {
      lifetime.show(
        {
          target: owner,
          doc: view.state.doc,
          selection: view.state.selection,
          focus: htmlTableFocus(view.state),
          range: htmlTableGridSelection(view.state),
        },
        display,
        onApply,
      );
    },
  };
}
