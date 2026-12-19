import { findClusterBreak } from "@codemirror/state";
import type { CodeBlockModel } from "./model";
import type { CodeEditPlan, CodeSelection } from "./editPlan";
import { finishCodePlan } from "./editPlan";
import {
  codeBodyAt,
  codeBodyText,
  codePartialTabExpansion,
} from "./sourceModel";

function virtualAt(model: CodeBlockModel, position: number): number {
  return model.blocks.findIndex(
    (block) => block.rows.length === 0 && block.opening?.line.to === position,
  );
}

export function planCodeEnter(
  model: CodeBlockModel,
  position: number,
): CodeEditPlan | null {
  return planCodeReplace(model, { anchor: position, head: position }, "\n");
}

export function planCodeReplace(
  model: CodeBlockModel,
  selection: CodeSelection,
  insert: string,
): CodeEditPlan | null {
  const low = Math.min(selection.anchor, selection.head);
  const high = Math.max(selection.anchor, selection.head);
  const virtual = low === high ? virtualAt(model, low) : -1;
  if (virtual >= 0) {
    if (!insert) return finishCodePlan([], low);
    const prefix = model.continuationPrefix(
      virtual,
      model.source.lineAt(low).number,
    );
    const payload = insert.replace(/\r\n?|\n/g, "\n" + prefix);
    const text = "\n" + prefix + payload;
    return finishCodePlan(
      [{ from: low, to: low, insert: text }],
      low + text.length,
    );
  }
  const start = codeBodyAt(model, low);
  const end = codeBodyAt(model, high);
  if (!start || !end || start.block !== end.block) return null;
  if (low === high && !insert) return finishCodePlan([], low);
  const block = model.blocks[start.block];
  const row = block.rows[start.row];
  const last = block.rows[end.row];
  const prefix = model.continuationPrefix(start.block, row.lineNumber);
  const from = low;
  let to = high;
  let before = "";
  let after = "";
  if (row.partialTab?.from === low) {
    const expansion = codePartialTabExpansion(model, start.block, start.row)!;
    before = expansion.insert.slice(0, expansion.bodyOffset);
  }
  if (last.partialTab?.from === high) {
    to = high + 1;
    after = " ".repeat(last.partialTab.residualColumns);
  }
  const payload = insert.replace(/\r\n?|\n/g, "\n" + prefix);
  const text = before + payload + after;
  return finishCodePlan(
    [{ from, to, insert: text }],
    from + before.length + payload.length,
  );
}

function removeEmpty(model: CodeBlockModel, index: number): CodeEditPlan {
  const block = model.blocks[index];
  const line = block.opening!.line;
  const ancestors = model.containerLine(
    index,
    model.source.lineAt(line.from).number,
  );
  const from =
    ancestors.findLast((part) => part.prefix)?.prefix?.to ?? line.from;
  const to = block.closing?.line.to ?? block.rows.at(-1)?.line.to ?? line.to;
  const owner = ancestors.at(-1);
  const change = { from, to, insert: "" };
  if (!owner) return finishCodePlan([change], from, from);
  if (owner.kind === "quote")
    return finishCodePlan([change], from, null, null, {
      lineFrom: line.from,
      bodyFrom: from,
      ownerFrom: owner.syntax.from,
      kind: "paragraph",
    });
  const initialLine = model.source.lineAt(owner.syntax.from);
  const list = model.listSource(index, ancestors.length - 1);
  const separator =
    initialLine.from === line.from && list.paragraphBefore
      ? model.source
          .sliceString(
            line.from,
            ancestors.slice(0, -1).findLast((part) => part.prefix)?.prefix
              ?.to ?? line.from,
          )
          .replace(/[ \t]+$/, "") + "\n"
      : "";
  const changes = separator
    ? [{ from: line.from, to: line.from, insert: separator }, change]
    : [change];
  const caret = from + separator.length;
  return finishCodePlan(changes, caret, null, {
    lineFrom: line.from + separator.length,
    bodyFrom: caret,
    ownerFrom: list.origin + separator.length,
    kind: initialLine.from === line.from ? "continuation" : "additional",
  });
}

export function planCodeDelete(
  model: CodeBlockModel,
  selection: CodeSelection,
  direction: "backward" | "forward",
): CodeEditPlan | null {
  if (selection.anchor !== selection.head)
    return planCodeReplace(model, selection, "");
  const position = selection.head;
  const virtual = virtualAt(model, position);
  if (virtual >= 0)
    return direction === "backward"
      ? removeEmpty(model, virtual)
      : finishCodePlan([], position);
  const at = codeBodyAt(model, position);
  if (!at) return null;
  const block = model.blocks[at.block];
  const row = block.rows[at.row];
  const leading = row.partialTab?.from ?? row.body.from;
  if (direction === "backward" && position === leading) {
    if (at.row === 0)
      return block.opening && codeBodyText(model, at.block) === ""
        ? removeEmpty(model, at.block)
        : finishCodePlan([], position);
    return planCodeReplace(
      model,
      { anchor: block.rows[at.row - 1].body.to, head: leading },
      "",
    );
  }
  if (direction === "forward" && position === row.body.to) {
    const next = block.rows[at.row + 1];
    return next
      ? planCodeReplace(
          model,
          { anchor: position, head: next.partialTab?.from ?? next.body.from },
          "",
        )
      : finishCodePlan([], position);
  }
  if (
    row.partialTab &&
    ((direction === "backward" && position === row.body.from) ||
      (direction === "forward" && position === leading))
  ) {
    const expansion = codePartialTabExpansion(model, at.block, at.row)!;
    const text = expansion.insert.slice(0, -1);
    const caret =
      direction === "backward"
        ? expansion.from + text.length
        : expansion.from + expansion.bodyOffset;
    return finishCodePlan(
      [{ from: expansion.from, to: expansion.to, insert: text }],
      caret,
    );
  }
  const text = model.source.sliceString(row.body.from, row.body.to);
  const offset = position - row.body.from;
  const other =
    row.body.from + findClusterBreak(text, offset, direction === "forward");
  return planCodeReplace(model, { anchor: position, head: other }, "");
}
