import { ChangeSet } from "@codemirror/state";
import type { ListBodyRow, ListModel, SourceRange } from "./model";
import {
  finishListPlan,
  listContainerPrefix,
  joinListContainerPrefix,
  listScopeText,
  listScopeColumn,
  listOpaqueInScope,
  listBodyNeedsDelimiter,
  listPrefixText,
  orderedSourceValue,
  orderedTailChanges,
  ownedIndentChanges,
  shiftIndentColumns,
  type CreatedListBody,
  type ListChange,
  type ListEditPlan,
  type ListSelection,
} from "./editPlan";
import { markdownColumns } from "./prefix";
import { listBodyAt } from "./sourceModel";
import type { CreatedQuoteBody } from "../quote/editPlan";

function intersects(change: SourceRange, range: SourceRange): boolean {
  return change.from === change.to
    ? range.from <= change.from && change.from <= range.to
    : change.from < range.to && range.from < change.to;
}

function admittedPlan(
  model: ListModel,
  changes: readonly ListChange[],
  caret: number,
  excluded: readonly SourceRange[],
  createdBodies: readonly CreatedListBody[] = [],
  outerQuoteBody: CreatedQuoteBody | null = null,
): ListEditPlan | null {
  if (
    changes.some((change) =>
      excluded.some((range) => intersects(change, range)),
    )
  )
    return null;
  return finishListPlan(
    model,
    changes,
    { anchor: caret, head: caret },
    createdBodies,
    outerQuoteBody,
  );
}

function bodyRow(
  model: ListModel,
  position: number,
  createdBodies: readonly CreatedListBody[],
): ListBodyRow | null {
  const row = listBodyAt(model, position);
  if (row) return row;
  const line = model.source.lineAt(position);
  const body = createdBodies.find(
    (record) =>
      record.lineFrom === line.from &&
      record.bodyFrom <= position &&
      position <= line.to,
  );
  if (!body) return null;
  const item = model.items.findIndex(
    (entry) => entry.prefix.full.from === body.ownerFrom,
  );
  if (
    item < 0 ||
    model.opaque.some(
      (leaf) =>
        listOpaqueInScope(model, item, leaf) && intersects(line, leaf.owned),
    )
  )
    return null;
  return {
    item,
    lineNumber: line.number,
    line: { from: line.from, to: line.to },
    body: { from: body.bodyFrom, to: line.to },
    syntax: { from: line.from, to: line.to },
    kind: body.kind,
  };
}

function ownedRows(
  model: ListModel,
  itemIndex: number,
  createdBodies: readonly CreatedListBody[],
): ListBodyRow[] {
  const rows = model.rows.filter(
    (row) => row.item === itemIndex && row.kind !== "marker",
  );
  for (const record of createdBodies) {
    if (
      record.ownerFrom !== model.items[itemIndex].prefix.full.from ||
      rows.some((row) => row.line.from === record.lineFrom)
    )
      continue;
    const row = bodyRow(model, record.bodyFrom, createdBodies);
    if (row) rows.push(row);
  }
  return rows.sort((left, right) => left.line.from - right.line.from);
}

function transferredBodies(
  model: ListModel,
  row: ListBodyRow,
  createdBodies: readonly CreatedListBody[],
  changes: readonly ListChange[],
  newOwnerFrom: number,
): CreatedListBody[] {
  const mapped = ChangeSet.of(changes, model.source.length);
  return createdBodies
    .filter(
      (record) =>
        record.ownerFrom === model.items[row.item].prefix.full.from &&
        record.lineFrom > row.line.from,
    )
    .map((record) => ({
      ...record,
      lineFrom: mapped.mapPos(record.lineFrom, -1),
      bodyFrom: mapped.mapPos(record.bodyFrom, 1),
      ownerFrom: newOwnerFrom,
    }));
}

function temporaryIndentChanges(
  model: ListModel,
  row: Pick<ListBodyRow, "item" | "line">,
  createdBodies: readonly CreatedListBody[],
  delta: number,
  changes: readonly ListChange[],
): ListChange[] {
  if (delta === 0) return [];
  return createdBodies
    .filter(
      (record) =>
        record.ownerFrom === model.items[row.item].prefix.full.from &&
        record.lineFrom > row.line.from &&
        !changes.some(
          (change) =>
            change.from <= record.lineFrom && record.bodyFrom <= change.to,
        ),
    )
    .map((record) => ({
      from: model.containerLine(
        row.item,
        model.source.lineAt(record.bodyFrom).number,
      ).origin,
      to: record.bodyFrom,
      insert: shiftIndentColumns(
        model.source.sliceString(
          model.containerLine(
            row.item,
            model.source.lineAt(record.bodyFrom).number,
          ).origin,
          record.bodyFrom,
        ),
        delta,
      ),
    }));
}

function temporaryTailIndentChanges(
  model: ListModel,
  itemIndex: number,
  delta: number,
  records: readonly CreatedListBody[],
  changes: readonly ListChange[],
): ListChange[] {
  const item = model.items[itemIndex];
  const group = model.groups[item.group];
  if (group.family !== "ordered") return [];
  return group.items
    .slice(group.items.indexOf(itemIndex) + 1)
    .flatMap((index) => {
      const sibling = model.items[index];
      const width =
        String(orderedSourceValue(sibling.renderedValue! + delta)).length -
        sibling.prefix.markerText.length +
        1;
      return temporaryIndentChanges(
        model,
        { item: index, line: model.source.line(sibling.lineNumber) },
        records,
        width,
        changes,
      );
    });
}

function structuralIndent(model: ListModel, itemIndex: number): string {
  return joinListContainerPrefix(
    listContainerPrefix(model, itemIndex),
    " ".repeat(model.items[itemIndex].syntaxIndentColumns),
  );
}

function sameLevelPrefix(
  model: ListModel,
  itemIndex: number,
  unchecked = false,
  lineNumber = model.items[itemIndex].lineNumber,
  outer = listContainerPrefix(model, itemIndex, lineNumber),
): string {
  const item = model.items[itemIndex];
  return joinListContainerPrefix(
    outer,
    listPrefixText(model, itemIndex, {
      ...(item.renderedValue === null
        ? {}
        : { orderedValue: item.renderedValue + 1 }),
      ...(unchecked && item.prefix.kind === "task" ? { taskState: " " } : {}),
    }),
  );
}

function nextNumberWidthDelta(model: ListModel, itemIndex: number): number {
  const item = model.items[itemIndex];
  return item.renderedValue === null
    ? 0
    : String(orderedSourceValue(item.renderedValue + 1)).length -
        item.prefix.markerText.length +
        1;
}

function sameLevelBodyPrefix(
  model: ListModel,
  row: ListBodyRow,
  bodyFrom: number,
  unchecked = false,
  outer = listContainerPrefix(model, row.item, row.lineNumber),
): string {
  const prefix = sameLevelPrefix(
    model,
    row.item,
    unchecked,
    row.lineNumber,
    outer,
  );
  // Protect literal leading whitespace at the newly created, known marker body only.
  return (
    prefix +
    (listBodyNeedsDelimiter(model.source.sliceString(bodyFrom, row.body.to))
      ? "\u200b"
      : "")
  );
}

function gapBefore(
  model: ListModel,
  itemIndex: number,
  lineNumber: number,
): number {
  let number = lineNumber - 1;
  while (
    number > 0 &&
    listScopeText(
      model,
      itemIndex,
      model.source.line(number).from,
      model.source.line(number).to,
    ).trim() === ""
  )
    number -= 1;
  return lineNumber - number;
}

function scopedItemEnd(model: ListModel, itemIndex: number): number {
  const item = model.items[itemIndex];
  let end = item.owned.to;
  let line = model.source.lineAt(end);
  // Lezer can include a trailing QuoteMark in a list item's syntax range.
  while (line.number > item.lineNumber) {
    const origin = model.containerLine(itemIndex, line.number).origin;
    if (end > origin && !/^[ \t]*$/.test(model.source.sliceString(origin, end)))
      break;
    line = model.source.line(line.number - 1);
    end = line.to;
  }
  return end;
}

function looseItem(
  model: ListModel,
  itemIndex: number,
  owned: readonly ListBodyRow[],
): boolean {
  const item = model.items[itemIndex];
  const siblings = model.groups[item.group].items;
  const ordinal = siblings.indexOf(itemIndex);
  const previous = ordinal > 0 ? model.items[siblings[ordinal - 1]] : null;
  const next =
    ordinal + 1 < siblings.length ? model.items[siblings[ordinal + 1]] : null;
  const marker = model.source.line(item.lineNumber);
  const bareGap = (from: number, to: number): boolean => {
    const gap = listScopeText(model, itemIndex, from, to);
    return /^\s*$/.test(gap) && (gap.match(/\n/g)?.length ?? 0) === 2;
  };
  if (
    previous &&
    bareGap(scopedItemEnd(model, siblings[ordinal - 1]), marker.from)
  )
    return true;
  if (next && bareGap(marker.to, next.prefix.full.from)) return true;
  return owned.some(
    (row) =>
      row.item === itemIndex &&
      row.kind === "additional" &&
      bareGap(marker.to, row.line.from),
  );
}

function emptyItemPlan(
  model: ListModel,
  itemIndex: number,
  excluded: readonly SourceRange[],
  existingBodies: readonly CreatedListBody[],
): ListEditPlan | null {
  const item = model.items[itemIndex];
  const marker = model.source.line(item.lineNumber);
  const origin = model.containerLine(itemIndex, marker.number).origin;
  const outer = listContainerPrefix(model, itemIndex);
  const group = model.groups[item.group];
  const ordinal = group.items.indexOf(itemIndex);
  if (group.items.length === 1 && item.parent === null) {
    const original = listPrefixText(model, itemIndex);
    const unchecked =
      item.prefix.kind === "task"
        ? listPrefixText(model, itemIndex, { taskState: " " })
        : original;
    const checked =
      item.prefix.taskToken !== null &&
      model.source.sliceString(
        item.prefix.taskToken.from + 1,
        item.prefix.taskToken.from + 2,
      ) !== " ";
    const insert = checked
      ? unchecked + "\n" + outer + original
      : original + "\n" + outer + unchecked;
    return admittedPlan(
      model,
      [{ from: origin, to: marker.to, insert }],
      origin + insert.length,
      excluded,
    );
  }
  const first = ordinal === 0;
  const final = ordinal === group.items.length - 1;
  const caretLine = item.parent === null && first ? 0 : 1;
  const lines = final ? 2 : item.parent === null && first ? 2 : 3;
  const before = Math.min(
    caretLine,
    Math.max(0, gapBefore(model, itemIndex, marker.number) - 1),
  );
  const next = final ? null : model.items[group.items[ordinal + 1]];
  const followingGap = next
    ? listScopeText(model, itemIndex, marker.to, next.prefix.full.from)
    : "";
  const after = Math.min(
    lines - caretLine - 1,
    /^\s*$/.test(followingGap)
      ? Math.max(0, (followingGap.match(/\n/g)?.length ?? 0) - 1)
      : 0,
  );
  const descendant = model.items.find((entry) => entry.parent === itemIndex);
  const indent = descendant?.prefix.indentText ?? item.prefix.indentText;
  const replacement = Array.from(
    { length: lines - before - after },
    () => indent,
  );
  const insert = replacement.join("\n" + outer);
  const caret =
    origin +
    replacement.slice(0, caretLine - before + 1).join("\n" + outer).length;
  const changes = [
    { from: origin, to: marker.to, insert },
    ...orderedTailChanges(
      model,
      itemIndex,
      group.orderedStart === null
        ? 0
        : group.orderedStart - item.renderedValue! - 1,
    ),
  ];
  changes.push(
    ...temporaryTailIndentChanges(
      model,
      itemIndex,
      group.orderedStart === null
        ? 0
        : group.orderedStart - item.renderedValue! - 1,
      existingBodies,
      changes,
    ),
  );
  const previous = ordinal > 0 ? model.items[group.items[ordinal - 1]] : null;
  // Removing an empty marker can attach its indented body to the preceding item.
  const ownerItem =
    previous &&
    listScopeColumn(
      model,
      group.items[ordinal - 1],
      previous.syntaxIndentColumns,
      itemIndex,
    ) <= markdownColumns(indent)
      ? previous
      : item.parent === null
        ? null
        : model.items[item.parent];
  const owner =
    ownerItem === null
      ? null
      : ChangeSet.of(changes, model.source.length).mapPos(
          ownerItem.prefix.full.from,
          -1,
        );
  const createdBodies: CreatedListBody[] =
    owner === null
      ? []
      : [
          {
            lineFrom: ChangeSet.of(changes, model.source.length)
              .apply(model.source)
              .lineAt(caret).from,
            bodyFrom: caret,
            ownerFrom: owner,
            kind: "additional",
            markerExit: true,
          },
        ];
  const quote = item.containerPath.at(-1);
  const mapped = ChangeSet.of(changes, model.source.length);
  const outerQuoteBody: CreatedQuoteBody | null =
    owner === null && quote?.kind === "quote"
      ? {
          lineFrom: mapped.apply(model.source).lineAt(caret).from,
          bodyFrom: caret,
          ownerFrom: mapped.mapPos(quote.syntax.from, -1),
          kind: "paragraph",
        }
      : null;
  return admittedPlan(
    model,
    changes,
    caret,
    excluded,
    createdBodies,
    outerQuoteBody,
  );
}

function continuationWhitespace(
  model: ListModel,
  row: ListBodyRow,
  delta: number,
): ListChange[] {
  const rows = model.rows.filter(
    (entry) => entry.item === row.item && entry.kind === "continuation",
  );
  const last = rows[rows.length - 1] ?? row;
  const next = model.rows.find(
    (entry) =>
      entry.item === row.item &&
      entry.kind === "additional" &&
      entry.line.from > last.line.to,
  );
  if (
    !next ||
    listScopeText(model, row.item, last.line.to, next.line.from) !== "\n\n"
  )
    return [];
  const indent = model.source.sliceString(
    model.containerLine(row.item, row.lineNumber).origin,
    row.body.from,
  );
  if (indent === "") return [];
  const replacementIndent =
    markdownColumns(indent) < model.items[row.item].syntaxIndentColumns
      ? indent
      : shiftIndentColumns(indent, delta);
  return [
    {
      from: last.line.to,
      to: next.line.from,
      insert:
        "\n" +
        listContainerPrefix(model, row.item, row.lineNumber) +
        replacementIndent +
        "\n",
    },
  ];
}

function promoteContinuation(
  model: ListModel,
  row: ListBodyRow,
  excluded: readonly SourceRange[],
  createdBodies: readonly CreatedListBody[],
): ListEditPlan | null {
  const origin = model.containerLine(row.item, row.lineNumber).origin;
  const insert = sameLevelBodyPrefix(
    model,
    row,
    row.body.from,
    false,
    listContainerPrefix(model, row.item, row.lineNumber, true),
  );
  const delta = nextNumberWidthDelta(model, row.item);
  const changes = [
    { from: origin, to: row.body.from, insert },
    ...ownedIndentChanges(model, row.item, delta, row.lineNumber),
    ...continuationWhitespace(model, row, delta),
    ...orderedTailChanges(model, row.item, 1),
  ];
  changes.push(
    ...temporaryIndentChanges(model, row, createdBodies, delta, changes),
    ...temporaryTailIndentChanges(model, row.item, 1, createdBodies, changes),
  );
  return admittedPlan(
    model,
    changes,
    origin + insert.length,
    excluded,
    transferredBodies(model, row, createdBodies, changes, origin),
  );
}

function ownedBodyEnter(
  model: ListModel,
  row: ListBodyRow,
  position: number,
  operation: "enter" | "shift-enter",
  excluded: readonly SourceRange[],
  existingBodies: readonly CreatedListBody[],
): ListEditPlan | null {
  if (
    operation === "enter" &&
    row.kind === "continuation" &&
    position === row.body.from
  )
    return promoteContinuation(model, row, excluded, existingBodies);
  if (operation === "enter" && row.body.from === row.body.to) {
    const descendants = model.items.flatMap((entry, index) => {
      if (entry.parent !== row.item) return [];
      const end = scopedItemEnd(model, index);
      return end < row.line.from ? [{ end }] : [];
    });
    const previous = descendants[descendants.length - 1];
    const afterDescendant =
      previous &&
      /^\s*$/.test(
        listScopeText(model, row.item, previous.end, row.line.from),
      ) &&
      !model.rows.some(
        (entry) => entry.item === row.item && entry.line.from > row.line.from,
      );
    if (afterDescendant) {
      const insert = "\n" + sameLevelPrefix(model, row.item, true);
      const from = previous.end;
      const changes = [
        { from, to: row.body.from, insert },
        ...orderedTailChanges(model, row.item, 1),
      ];
      changes.push(
        ...temporaryTailIndentChanges(
          model,
          row.item,
          1,
          existingBodies,
          changes,
        ),
      );
      return admittedPlan(model, changes, from + insert.length, excluded);
    }
  }
  const continuation = operation === "enter" && row.kind === "continuation";
  const origin = model.containerLine(row.item, row.lineNumber).origin;
  const outer = listContainerPrefix(model, row.item, row.lineNumber);
  const originalIndent = model.source.sliceString(origin, row.body.from);
  const softIndent =
    operation === "shift-enter" &&
    row.kind === "continuation" &&
    markdownColumns(originalIndent) < model.items[row.item].syntaxIndentColumns
      ? " ".repeat(model.items[row.item].syntaxIndentColumns)
      : originalIndent;
  const prefix = continuation
    ? sameLevelBodyPrefix(model, row, position, position === row.body.to)
    : joinListContainerPrefix(outer, softIndent);
  const insert =
    (operation === "enter" && !continuation ? "\n" + outer + "\n" : "\n") +
    prefix;
  const changes = [
    { from: position, to: position, insert },
    ...(continuation
      ? ownedIndentChanges(
          model,
          row.item,
          nextNumberWidthDelta(model, row.item),
          row.lineNumber,
        )
      : []),
    ...(continuation ? orderedTailChanges(model, row.item, 1) : []),
  ];
  if (continuation)
    changes.push(
      ...temporaryIndentChanges(
        model,
        row,
        existingBodies,
        nextNumberWidthDelta(model, row.item),
        changes,
      ),
      ...temporaryTailIndentChanges(
        model,
        row.item,
        1,
        existingBodies,
        changes,
      ),
    );
  const mapped = ChangeSet.of(changes, model.source.length);
  const caret = position + insert.length;
  const ownerFrom = mapped.mapPos(model.items[row.item].prefix.full.from, -1);
  const createdBodies: CreatedListBody[] = continuation
    ? transferredBodies(
        model,
        row,
        existingBodies,
        changes,
        position + 1 + outer.length,
      )
    : [];
  if (position === row.body.from)
    createdBodies.push({
      lineFrom: mapped.mapPos(row.line.from, -1),
      bodyFrom: mapped.mapPos(row.body.from, -1),
      ownerFrom,
      kind: row.kind === "marker" ? "continuation" : row.kind,
    });
  if (!continuation && position === row.body.to)
    createdBodies.push({
      lineFrom: caret - prefix.length,
      bodyFrom: caret,
      ownerFrom,
      kind: row.kind === "marker" ? "continuation" : row.kind,
    });
  return admittedPlan(model, changes, caret, excluded, createdBodies);
}

export function planListEnter(
  model: ListModel,
  position: number,
  operation: "enter" | "shift-enter",
  createdBodies: readonly CreatedListBody[] = [],
  excluded: readonly SourceRange[] = [],
): ListEditPlan | null {
  const row = bodyRow(model, position, createdBodies);
  if (
    !row ||
    excluded.some((range) => range.from <= position && position <= range.to)
  )
    return null;
  if (row.kind !== "marker")
    return ownedBodyEnter(
      model,
      row,
      position,
      operation,
      excluded,
      createdBodies,
    );
  const item = model.items[row.item];
  const empty = row.body.from === row.body.to;
  if (operation === "shift-enter") {
    if (empty) return null;
    const indent = structuralIndent(model, row.item);
    const insert = "\n" + indent;
    const caret = position + insert.length;
    return admittedPlan(
      model,
      [{ from: position, to: position, insert }],
      caret,
      excluded,
      position === row.body.to
        ? [
            {
              lineFrom: position + 1,
              bodyFrom: caret,
              ownerFrom: item.prefix.full.from,
              kind: "continuation",
            },
          ]
        : [],
    );
  }
  const owned = ownedRows(model, row.item, createdBodies);
  const hasParagraph = owned.some((entry) => entry.body.from < entry.body.to);
  if (empty && !hasParagraph)
    return emptyItemPlan(model, row.item, excluded, createdBodies);
  const first = owned[0];
  if (
    position === row.body.to &&
    first &&
    first.lineNumber === row.lineNumber + 1
  )
    return promoteContinuation(
      model,
      { ...first, kind: "continuation" },
      excluded,
      createdBodies,
    );
  const prefix = sameLevelBodyPrefix(
    model,
    row,
    position,
    position === row.body.to,
  );
  const separator = looseItem(model, row.item, owned)
    ? "\n" +
      listContainerPrefix(model, row.item) +
      item.prefix.indentText +
      "\n"
    : "\n";
  const insert = separator + prefix;
  const changes: ListChange[] = [{ from: position, to: position, insert }];
  if (position === row.body.from && item.prefix.taskToken !== null) {
    const from = item.prefix.taskToken.from + 1;
    if (model.source.sliceString(from, from + 1) !== " ")
      changes.push({ from, to: from + 1, insert: " " });
  }
  changes.push(
    ...ownedIndentChanges(
      model,
      row.item,
      nextNumberWidthDelta(model, row.item),
    ),
    ...orderedTailChanges(model, row.item, 1),
  );
  changes.push(
    ...temporaryIndentChanges(
      model,
      row,
      createdBodies,
      nextNumberWidthDelta(model, row.item),
      changes,
    ),
    ...temporaryTailIndentChanges(model, row.item, 1, createdBodies, changes),
  );
  return admittedPlan(
    model,
    changes,
    position + insert.length,
    excluded,
    transferredBodies(
      model,
      row,
      createdBodies,
      changes,
      position + separator.length + listContainerPrefix(model, row.item).length,
    ),
  );
}

export function planListCheckbox(
  model: ListModel,
  position: number,
  selection: ListSelection,
  excluded: readonly SourceRange[] = [],
): ListEditPlan | null {
  if (excluded.some((range) => range.from <= position && position <= range.to))
    return null;
  const item = model.items.find(
    (entry) =>
      entry.prefix.taskToken !== null &&
      entry.prefix.taskToken.from <= position &&
      position < entry.prefix.taskToken.to - 1,
  );
  if (!item) return null;
  const from = item.prefix.taskToken!.from + 1;
  const change = {
    from,
    to: from + 1,
    insert: model.source.sliceString(from, from + 1) === " " ? "x" : " ",
  };
  if (excluded.some((range) => intersects(change, range))) return null;
  return finishListPlan(model, [change], selection);
}
