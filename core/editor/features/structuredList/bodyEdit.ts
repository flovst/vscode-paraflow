import { ChangeSet, findClusterBreak } from "@codemirror/state";
import type { MarkdownNode, MarkdownTree } from "../../markdownContext";
import type { ListBodyRow, ListModel, SourceRange } from "./model";
import type { CreatedListBody, ListEditPlan, ListSelection } from "./editPlan";
import {
  finishListPlan,
  listBodyNeedsDelimiter,
  listScopeText,
  listOpaqueInScope,
} from "./editPlan";
import { listBodyDelimiter } from "./sourceModel";

function fullSelection(model: ListModel, selection: ListSelection): boolean {
  return (
    Math.min(selection.anchor, selection.head) === 0 &&
    Math.max(selection.anchor, selection.head) === model.source.length
  );
}

export function mapListSelection(
  model: ListModel,
  selection: ListSelection,
): ListSelection {
  if (fullSelection(model, selection)) return selection;
  const low = Math.min(selection.anchor, selection.head);
  const high = Math.max(selection.anchor, selection.head);
  const start = model.rows.findLast(
    (row) =>
      model.containerLine(row.item, row.lineNumber).origin <= low &&
      low < row.body.from,
  );
  const end = model.rows.findLast(
    (row) =>
      model.containerLine(row.item, row.lineNumber).origin <= high &&
      high < row.body.from,
  );
  const from = start?.body.from ?? low;
  const to =
    start && start === end
      ? from
      : end
        ? model.containerLine(end.item, end.lineNumber).origin
        : high;
  return selection.anchor <= selection.head
    ? { anchor: from, head: to }
    : { anchor: to, head: from };
}

function bodyRows(
  model: ListModel,
  created: readonly CreatedListBody[],
): ListBodyRow[] {
  const rows = [...model.rows];
  for (const record of created) {
    if (rows.some((row) => row.line.from === record.lineFrom)) continue;
    const item = model.items.findIndex(
      (entry) => entry.prefix.full.from === record.ownerFrom,
    );
    const line = model.source.lineAt(record.bodyFrom);
    if (
      item < 0 ||
      line.from !== record.lineFrom ||
      model.opaque.some(
        (leaf) =>
          listOpaqueInScope(model, item, leaf) &&
          leaf.owned.from <= line.to &&
          line.from <= leaf.owned.to,
      )
    )
      continue;
    rows.push({
      item,
      lineNumber: line.number,
      line: { from: line.from, to: line.to },
      body: { from: record.bodyFrom, to: line.to },
      syntax: { from: line.from, to: line.to },
      kind: record.kind,
    });
  }
  return rows.sort((left, right) => left.line.from - right.line.from);
}

function intersects(range: SourceRange, other: SourceRange): boolean {
  return range.from < other.to && other.from < range.to;
}

function obstructed(
  model: ListModel,
  range: SourceRange,
  excluded: readonly SourceRange[],
  item: number,
): boolean {
  const opaque = model.opaque.filter((leaf) =>
    listOpaqueInScope(model, item, leaf),
  );
  return [...excluded, ...opaque.map((leaf) => leaf.owned)].some((other) =>
    range.from === range.to
      ? other.from <= range.from && range.from <= other.to
      : intersects(range, other),
  );
}

function replacementPlan(
  model: ListModel,
  from: number,
  to: number,
  insert: string,
  row: ListBodyRow | undefined,
  records: readonly CreatedListBody[],
): ListEditPlan | null {
  if (model.source.sliceString(from, to) === insert) return null;
  const changes = [{ from, to, insert }];
  let mapped = ChangeSet.of(changes, model.source.length);
  let changed = mapped.apply(model.source);
  let delimiterLength = 0;
  if (row) {
    const delimiter = listBodyDelimiter(model, row);
    const bodyFrom = row.body.from;
    const line = changed.lineAt(bodyFrom);
    const body = changed.sliceString(bodyFrom, line.to);
    const needsDelimiter = listBodyNeedsDelimiter(body);
    if (needsDelimiter && !delimiter) {
      if (from === bodyFrom)
        changes[0] = { from, to, insert: "\u200b" + insert };
      else changes.unshift({ from: bodyFrom, to: bodyFrom, insert: "\u200b" });
      delimiterLength = 1;
    } else if (!needsDelimiter && delimiter && !body.startsWith("\u200b")) {
      // Removing the delimiter must not reclassify a literal body U+200B.
      changes.unshift({ ...delimiter, insert: "" });
      delimiterLength = -1;
    }
    if (delimiterLength) {
      mapped = ChangeSet.of(changes, model.source.length);
      changed = mapped.apply(model.source);
    }
  }
  const caret = from + insert.length + delimiterLength;
  const created: CreatedListBody[] = [];
  if (
    row &&
    row.kind !== "marker" &&
    model.items[row.item].prefix.full.from < from
  ) {
    const lineFrom = mapped.mapPos(row.line.from, -1);
    const bodyFrom = mapped.mapPos(row.body.from, -1);
    const line = changed.lineAt(bodyFrom);
    if (
      line.from === lineFrom &&
      /^[ \t]*$/.test(changed.sliceString(bodyFrom, line.to))
    ) {
      created.push({
        lineFrom,
        bodyFrom,
        ownerFrom: mapped.mapPos(model.items[row.item].prefix.full.from, -1),
        kind: row.kind,
      });
    }
  }
  const consumed: number[] = [];
  records.forEach((record, index) => {
    const ownerRemoved = from <= record.ownerFrom && record.ownerFrom < to;
    const lineTo = model.source.lineAt(record.bodyFrom).to;
    if (ownerRemoved || (record.lineFrom <= to && from <= lineTo))
      consumed.push(index);
    if (!row || !ownerRemoved || record.lineFrom < to) return;
    const lineFrom = mapped.mapPos(record.lineFrom, -1);
    const bodyFrom = mapped.mapPos(record.bodyFrom, -1);
    const line = changed.lineAt(bodyFrom);
    if (
      line.from === lineFrom &&
      /^[ \t]*$/.test(changed.sliceString(bodyFrom, line.to))
    ) {
      created.push({
        ...record,
        lineFrom,
        bodyFrom,
        ownerFrom: mapped.mapPos(model.items[row.item].prefix.full.from, -1),
      });
    }
  });
  const plan = finishListPlan(
    model,
    changes,
    { anchor: caret, head: caret },
    created,
  );
  return consumed.length ? { ...plan, consumedBodies: consumed } : plan;
}

function containsHtml(node: MarkdownNode): boolean {
  if (node.name === "HTMLTag" || node.name === "HTMLBlock") return true;
  for (let child = node.firstChild; child; child = child.nextSibling)
    if (containsHtml(child)) return true;
  return false;
}

/** Only source whitespace may separate two already confirmed body boundaries. */
function whitespaceGap(
  model: ListModel,
  item: number,
  from: number,
  to: number,
): boolean {
  return /^[ \t\n]*$/.test(listScopeText(model, item, from, to));
}

function sameScope(model: ListModel, left: number, right: number): boolean {
  const path = (item: number) => {
    const value = model.items[item];
    const boundary = value.containerPath.findLastIndex(
      (part) =>
        part.kind === "quote" ||
        model.source.lineAt(part.syntax.from).number === value.lineNumber,
    );
    return value.containerPath
      .slice(0, boundary + 1)
      .map((part) => part.kind + ":" + part.syntax.from)
      .join("/");
  };
  return path(left) === path(right);
}

export function planListDelete(
  model: ListModel,
  tree: MarkdownTree,
  position: number,
  direction: "backward" | "forward",
  createdBodies: readonly CreatedListBody[] = [],
  excluded: readonly SourceRange[] = [],
): ListEditPlan | null {
  const rows = bodyRows(model, createdBodies);
  const index = rows.findIndex(
    (entry) =>
      entry.body.from <= position &&
      position <= entry.body.to &&
      model.source.lineAt(position).from === entry.line.from,
  );
  if (
    index < 0 ||
    excluded.some((range) => range.from <= position && position <= range.to)
  )
    return null;
  const row = rows[index];
  const forward = direction === "forward";
  if (forward ? position < row.body.to : position > row.body.from) {
    const body = model.source.sliceString(row.body.from, row.body.to);
    const boundary =
      row.body.from +
      findClusterBreak(body, position - row.body.from, forward, true);
    return replacementPlan(
      model,
      Math.min(position, boundary),
      Math.max(position, boundary),
      "",
      row,
      createdBodies,
    );
  }
  if (!forward) {
    if (row.kind === "marker") return null;
    const previous = rows[index - 1];
    if (
      !previous ||
      !sameScope(model, previous.item, row.item) ||
      !whitespaceGap(model, row.item, previous.body.to, row.line.from)
    )
      return null;
    const range = { from: previous.body.to, to: row.body.from };
    const next = rows[index + 1];
    if (
      row.kind === "additional" &&
      row.body.from === row.body.to &&
      next?.kind === "marker" &&
      next.lineNumber === row.lineNumber + 2 &&
      sameScope(model, row.item, next.item) &&
      (model.items[next.item].group === model.items[row.item].group ||
        model.items[next.item].prefix.full.from <
          model.items[row.item].owned.to) &&
      whitespaceGap(model, row.item, row.line.to, next.line.from)
    ) {
      // A lone separator belongs to the removed empty body, not the following item.
      range.to = model.source.line(row.lineNumber + 1).to;
    }
    if (obstructed(model, range, excluded, row.item)) return null;
    return replacementPlan(
      model,
      range.from,
      range.to,
      "",
      previous,
      createdBodies,
    );
  }
  const next = rows[index + 1];
  if (
    next &&
    sameScope(model, row.item, next.item) &&
    whitespaceGap(model, row.item, row.body.to, next.line.from)
  ) {
    const range = { from: row.body.to, to: next.body.from };
    if (obstructed(model, range, excluded, row.item)) return null;
    return replacementPlan(model, range.from, range.to, "", row, createdBodies);
  }
  const paragraphScope = model.items[row.item].containerPath.findLast(
    (part) => part.kind === "quote",
  );
  const scopeNode = paragraphScope
    ? tree.resolveInner(paragraphScope.syntax.from + 1, 1)
    : tree.topNode;
  let container = scopeNode;
  while (paragraphScope && container.name !== "Blockquote")
    container = container.parent!;
  for (let node = container.firstChild; node; node = node.nextSibling) {
    if (node.name === "QuoteMark") continue;
    if (node.from <= position) continue;
    if (
      node.name !== "Paragraph" ||
      !whitespaceGap(model, row.item, position, node.from) ||
      containsHtml(node)
    )
      return null;
    const range = { from: position, to: node.from };
    if (
      obstructed(model, range, excluded, row.item) ||
      excluded.some((other) => intersects(node, other))
    )
      return null;
    return replacementPlan(model, position, node.from, "", row, createdBodies);
  }
  const tail = listScopeText(model, row.item, position, model.source.length);
  if (tail !== "\n" && tail !== "\n\n") return null;
  if (
    obstructed(
      model,
      { from: position, to: model.source.length },
      excluded,
      row.item,
    )
  )
    return null;
  return replacementPlan(
    model,
    position,
    model.source.length,
    "",
    row,
    createdBodies,
  );
}

export function planListReplace(
  model: ListModel,
  selection: ListSelection,
  insert: string,
  createdBodies: readonly CreatedListBody[] = [],
  excluded: readonly SourceRange[] = [],
): ListEditPlan | null {
  const mapped = mapListSelection(model, selection);
  const from = Math.min(mapped.anchor, mapped.head);
  const to = Math.max(mapped.anchor, mapped.head);
  if (fullSelection(model, selection))
    return replacementPlan(model, from, to, insert, undefined, createdBodies);
  const rows = bodyRows(model, createdBodies);
  const first = rows.find(
    (row) => row.body.from <= from && from <= row.body.to,
  );
  const last = rows.find((row) => row.line.from <= to && to <= row.body.to);
  if (!first || !last || obstructed(model, { from, to }, excluded, first.item))
    return null;
  const selectedRows = rows.slice(rows.indexOf(first), rows.indexOf(last) + 1);
  if (
    selectedRows.some(
      (row, index) =>
        index > 0 &&
        (!sameScope(model, first.item, row.item) ||
          !whitespaceGap(
            model,
            first.item,
            selectedRows[index - 1].line.to,
            row.line.from,
          )),
    )
  )
    return null;
  return replacementPlan(model, from, to, insert, first, createdBodies);
}
