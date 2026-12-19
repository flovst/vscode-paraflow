import type { EditorView } from "@codemirror/view";
import { selectTableBlockExit } from "./blockExitTransaction";
import { resolveTableBlock } from "./blockOwner";
import { focusTableExit } from "./exitView";
import type { TableTarget } from "./transaction";

export function exitMarkdownTable(
  view: EditorView,
  target: TableTarget,
  direction: -1 | 1,
  x?: number,
): boolean {
  const owner = resolveTableBlock(
    view.state,
    target.model.tables[target.table].syntax.from,
  );
  if (
    owner?.kind !== "markdown" ||
    owner.target.model !== target.model ||
    owner.target.table !== target.table
  )
    return false;
  const result = selectTableBlockExit(view, owner, direction, x);
  if (!result) return false;
  if (result === "virtual") focusTableExit(view);
  else view.focus();
  return true;
}
