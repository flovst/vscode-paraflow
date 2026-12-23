import { ChangeSet, EditorSelection } from "@codemirror/state";
import type { ListBodyRow, ListModel, SourceRange } from "./model";
import {
  finishListPlan,
  joinListContainerPrefix,
  listBodyNeedsDelimiter,
  listContainerPrefix,
  listOpaqueInScope,
  listScopeColumn,
  listScopeText,
  orderedSourceValue,
  rewriteStructuralIndent,
  type CreatedListBody,
  type ListChange,
  type ListEditPlan,
  type ListSelection,
} from "./editPlan";
import { markdownColumns } from "./prefix";
import { listBodyAt, listBodyDelimiter } from "./sourceModel";

type Operation = "tab" | "shift-tab";

function overlaps(left: SourceRange, right: SourceRange): boolean {
  return left.from === left.to
    ? right.from <= left.from && left.from <= right.to
    : left.from < right.to && right.from < left.to;
}

function indentParent(model: ListModel, index: number): number | null {
  const current = model.items[index];
  for (let before = index - 1; before >= 0; before -= 1) {
    const item = model.items[before];
    if (item.parent !== current.parent) continue;
    if (!samePath(model, before, index)) continue;
    const gap = listScopeText(
      model,
      index,
      item.owned.to,
      current.prefix.full.from,
    );
    if (!/^\s*$/.test(gap)) return null;
    if (
      model.groups[item.group].family === model.groups[current.group].family &&
      /\n\n\n/.test(gap)
    )
      return null;
    return before;
  }
  return null;
}

function samePath(model: ListModel, left: number, right: number): boolean {
  const a = model.items[left].containerPath;
  const b = model.items[right].containerPath;
  return (
    a.length === b.length &&
    a.every(
      (part, index) =>
        part.kind === b[index].kind &&
        part.syntax.from === b[index].syntax.from,
    )
  );
}

function sameContainer(model: ListModel, left: number, right: number): boolean {
  const path = (index: number) => {
    const item = model.items[index];
    const lastQuote = item.containerPath.findLastIndex(
      (part) => part.kind === "quote",
    );
    return item.containerPath.slice(0, lastQuote + 1);
  };
  const a = path(left),
    b = path(right);
  return (
    a.length === b.length &&
    a.every(
      (part, index) =>
        part.kind === b[index].kind &&
        part.syntax.from === b[index].syntax.from,
    )
  );
}

function markerColumn(model: ListModel, index: number): number {
  return model.items[index].syntaxIndentColumns;
}

function movementDelta(
  model: ListModel,
  index: number,
  operation: Operation,
): number | null {
  const item = model.items[index];
  const parent = operation === "tab" ? indentParent(model, index) : item.parent;
  if (parent === null) return null;
  const target =
    operation === "tab"
      ? markerColumn(model, parent)
      : model.items[parent].prefix.indentColumns;
  return (
    listScopeColumn(model, parent, target, index, item.lineNumber) -
    item.prefix.indentColumns
  );
}

/** Source origins identify structure slots even when markers share a physical line. */
function indentation(model: ListModel, created: readonly CreatedListBody[]) {
  const slots = new Map<
    number,
    {
      indent: string;
      structure: number;
      delta: number;
      width: number;
    }
  >();
  const numbers = new Map<number, number>();
  const numberBodies = new Map<number, SourceRange | null>();
  const paragraphs = new Set<number>();
  const extra: ListChange[] = [];

  function move(
    owner: number,
    from: number,
    to: number,
    delta: number,
    emptyBody = false,
  ): void {
    const first = model.source.lineAt(from).number;
    const last = model.source.lineAt(to).number;
    for (let number = first; number <= last; number += 1) {
      const line = model.source.line(number);
      const origin = model.containerLine(owner, number).origin;
      const text = model.source.sliceString(origin, line.to);
      if (
        !emptyBody &&
        !text.trim() &&
        !created.some((record) => record.lineFrom === line.from) &&
        !model.opaque.some((leaf) => overlaps(line, leaf.owned))
      )
        continue;
      const indent = /^[ \t]*/.exec(text)![0];
      const structure = structuralColumns(model, owner, number, created);
      const shift = Math.max(-structure, delta);
      slots.set(origin, {
        indent,
        structure,
        delta: shift,
        width: slots.get(origin)?.width ?? 0,
      });
    }
  }

  function tail(index: number, delta: number): void {
    const item = model.items[index];
    const group = model.groups[item.group];
    if (group.family !== "ordered") return;
    for (const sibling of group.items.slice(group.items.indexOf(index) + 1)) {
      numbers.set(sibling, model.items[sibling].renderedValue! + delta);
    }
  }

  function changes(): ListChange[] {
    const edits = [...extra];
    for (const [index, value] of numbers) {
      const item = model.items[index];
      const width =
        String(orderedSourceValue(value)).length -
        (item.prefix.markerText.length - 1);
      if (!width) continue;
      const scope = numberBodies.has(index)
        ? numberBodies.get(index)
        : ownedRange(model, index, created);
      if (!scope) continue;
      for (
        let number = item.lineNumber + 1;
        number <= model.source.lineAt(scope.to).number;
        number += 1
      ) {
        const line = model.source.line(number);
        if (line.from < scope.from) continue;
        const origin = model.containerLine(index, number).origin;
        const text = model.source.sliceString(origin, line.to);
        const indent = /^[ \t]*/.exec(text)![0];
        const insideLeaf = model.opaque.some(
          (leaf) =>
            listOpaqueInScope(model, index, leaf) && overlaps(line, leaf.owned),
        );
        if (
          (!text.trim() &&
            !insideLeaf &&
            !created.some((record) => record.lineFrom === line.from)) ||
          markdownColumns(indent) < item.syntaxIndentColumns
        )
          continue;
        const slot = slots.get(origin) ?? {
          indent,
          structure: structuralColumns(model, index, number, created),
          delta: 0,
          width: 0,
        };
        slot.width += width;
        slots.set(origin, slot);
      }
    }
    for (const [origin, slot] of slots) {
      if (
        [...paragraphs].some(
          (index) => model.items[index].prefix.full.from === origin,
        )
      )
        continue;
      const moved = rewriteStructuralIndent(
        slot.indent,
        slot.structure,
        slot.delta,
      );
      const indent = slot.width
        ? rewriteStructuralIndent(
            moved,
            slot.structure + slot.delta,
            slot.width,
          )
        : moved;
      const outer = model.source.sliceString(
        model.source.lineAt(origin).from,
        origin,
      );
      const insert = joinListContainerPrefix(outer, indent).slice(outer.length);
      const to = origin + slot.indent.length;
      if (model.source.sliceString(origin, to) !== insert)
        edits.push({ from: origin, to, insert });
    }
    for (const [index, value] of numbers) {
      if (paragraphs.has(index)) continue;
      const prefix = model.items[index].prefix;
      const from = prefix.full.from + prefix.indentText.length;
      const to = from + prefix.markerText.length - 1;
      const insert = String(orderedSourceValue(value));
      if (model.source.sliceString(from, to) !== insert)
        edits.push({ from, to, insert });
    }
    for (const index of paragraphs)
      edits.push({ ...model.items[index].prefix.full, insert: "" });
    return edits;
  }
  return {
    model,
    structure(owner: number, number: number) {
      const slot = slots.get(model.containerLine(owner, number).origin)!;
      return slot.structure + slot.delta;
    },
    numbers,
    numberBodies,
    paragraphs,
    extra,
    move,
    tail,
    changes,
  };
}

function structuralColumns(
  model: ListModel,
  scope: number,
  number: number,
  created: readonly CreatedListBody[],
): number {
  const line = model.source.line(number);
  const origin = model.containerLine(scope, number).origin;
  const indent = /^[ \t]*/.exec(model.source.sliceString(origin, line.to))![0];
  const record = created.find((value) => value.lineFrom === line.from);
  if (record)
    return markdownColumns(model.source.sliceString(origin, record.bodyFrom));
  const marker = model.items.find(
    (item) => item.lineNumber === number && item.prefix.full.from === origin,
  );
  if (marker) return marker.prefix.indentColumns;
  const row = model.rows.find(
    (value) =>
      value.lineNumber === number &&
      model.containerLine(value.item, number).origin === origin,
  );
  const leaf = model.opaque
    .filter(
      (value) =>
        listOpaqueInScope(model, scope, value) && overlaps(line, value.owned),
    )
    .sort(
      (left, right) =>
        model.items[right.item].depth - model.items[left.item].depth,
    )[0];
  const owner = row?.item ?? leaf?.item;
  return Math.min(
    markdownColumns(indent),
    owner === undefined
      ? markdownColumns(indent)
      : listScopeColumn(
          model,
          owner,
          model.items[owner].syntaxIndentColumns,
          scope,
          number,
        ),
  );
}

function ownedRange(
  model: ListModel,
  index: number,
  created: readonly CreatedListBody[],
): SourceRange {
  let to = model.items[index].owned.to;
  for (const record of created) {
    let owner: number | null = model.items.findIndex(
      (item) => item.prefix.full.from === record.ownerFrom,
    );
    if (owner < 0) continue;
    while (owner !== null) {
      if (owner === index) {
        to = Math.max(to, model.source.lineAt(record.lineFrom).to);
        break;
      }
      owner = model.items[owner].parent;
    }
  }
  return { from: model.items[index].owned.from, to };
}

function finishMovement(
  edits: ReturnType<typeof indentation>,
  selection: ListSelection,
  excluded: readonly SourceRange[],
  created: readonly CreatedListBody[],
  ownerFor: (record: CreatedListBody, owner: number) => number | null = (
    _record,
    owner,
  ) => owner,
): ListEditPlan | null {
  const { model } = edits;
  const changes = edits.changes();
  const result = finish(model, selection, changes, excluded);
  if (!result) return null;
  const set = ChangeSet.of(changes, model.source.length);
  const source = set.apply(model.source);
  const consumedBodies: number[] = [];
  let outerQuoteBody: ListEditPlan["outerQuoteBody"] = null;
  const records = created.flatMap((record, recordIndex) => {
    const oldOwner = model.items.findIndex(
      (item) => item.prefix.full.from === record.ownerFrom,
    );
    if (oldOwner < 0) return [];
    const owner = ownerFor(record, oldOwner);
    const oldLine = model.source.lineAt(record.lineFrom);
    if (
      owner === oldOwner &&
      !changes.some(
        (change) => change.from <= oldLine.to && oldLine.from <= change.to,
      )
    )
      return [];
    consumedBodies.push(recordIndex);
    if (owner === null) {
      const quote = model.items[oldOwner].containerPath.at(-1);
      if (quote?.kind === "quote" && record.bodyFrom === oldLine.to) {
        const bodyFrom = set.mapPos(record.bodyFrom, -1);
        outerQuoteBody = {
          lineFrom: source.lineAt(bodyFrom).from,
          bodyFrom,
          ownerFrom: set.mapPos(quote.syntax.from, -1),
          kind: "paragraph",
        };
      }
      return [];
    }
    const line = source.lineAt(set.mapPos(record.lineFrom, -1));
    const ownerFrom = set.mapPos(model.items[owner].prefix.full.from, -1);
    return [
      {
        lineFrom: line.from,
        bodyFrom: line.to - (oldLine.to - record.bodyFrom),
        ownerFrom,
        kind: record.kind,
      },
    ];
  });
  const promoted = [...edits.paragraphs]
    .map((index) => model.items[index])
    .find(
      (item) =>
        item.parent === null &&
        item.prefix.full.to === model.source.line(item.lineNumber).to,
    );
  const quote = promoted?.containerPath.at(-1);
  const bodyFrom = promoted ? set.mapPos(promoted.prefix.full.to, -1) : 0;
  if (quote?.kind === "quote")
    outerQuoteBody = {
      lineFrom: source.lineAt(bodyFrom).from,
      bodyFrom,
      ownerFrom: set.mapPos(quote.syntax.from, -1),
      kind: "paragraph",
    };
  return { ...result, createdBodies: records, consumedBodies, outerQuoteBody };
}

function finish(
  model: ListModel,
  selection: ListSelection,
  changes: readonly ListChange[],
  excluded: readonly SourceRange[],
): ListEditPlan | null {
  if (
    changes.some(
      (change) =>
        excluded.some((range) => overlaps(change, range)) ||
        externalWithin(model, model.source.lineAt(change.from), excluded),
    )
  )
    return null;
  const set = ChangeSet.of(changes, model.source.length);
  const mapped =
    selection.anchor === selection.head
      ? {
          anchor: set.mapPos(selection.head, 1),
          head: set.mapPos(selection.head, 1),
        }
      : EditorSelection.range(selection.anchor, selection.head).map(set);
  return finishListPlan(model, changes, {
    anchor: mapped.anchor,
    head: mapped.head,
  });
}

function externalWithin(
  model: ListModel,
  range: SourceRange,
  excluded: readonly SourceRange[],
): boolean {
  return (
    excluded.some((owner) => overlaps(range, owner)) ||
    model.opaque.some(
      (leaf) => leaf.kind === "external" && overlaps(range, leaf.owned),
    )
  );
}

function bodyRow(
  model: ListModel,
  position: number,
  created: readonly CreatedListBody[],
): ListBodyRow | null {
  const found = listBodyAt(model, position);
  if (found) return found;
  const line = model.source.lineAt(position);
  const record = created.find(
    (value) =>
      value.lineFrom === line.from &&
      value.bodyFrom <= position &&
      position <= line.to,
  );
  if (!record) return null;
  const item = model.items.findIndex(
    (value) => value.prefix.full.from === record.ownerFrom,
  );
  if (
    item < 0 ||
    model.opaque.some(
      (leaf) =>
        listOpaqueInScope(model, item, leaf) && overlaps(line, leaf.owned),
    )
  )
    return null;
  return {
    item,
    lineNumber: line.number,
    line,
    body: { from: record.bodyFrom, to: line.to },
    syntax: line,
    kind: record.kind,
  };
}

function literalTab(
  model: ListModel,
  selection: ListSelection,
  row: ListBodyRow | null,
  excluded: readonly SourceRange[],
): ListEditPlan | null {
  const from = Math.min(selection.anchor, selection.head);
  const to = Math.max(selection.anchor, selection.head);
  const changes: ListChange[] = [{ from, to, insert: "\t" }];
  if (row) {
    const preceding = model.source.sliceString(row.body.from, from);
    const recognized = listBodyDelimiter(model, row) !== null;
    if (!recognized && /^[ \t]*$/.test(preceding)) {
      if (row.body.from === from) changes[0] = { from, to, insert: "\u200b\t" };
      else
        changes.unshift({
          from: row.body.from,
          to: row.body.from,
          insert: "\u200b",
        });
    }
  }
  const result = finish(model, { anchor: to, head: to }, changes, excluded);
  return result;
}

function orderedIndentStart(model: ListModel, parent: number): number {
  const child = model.items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => item.parent === parent)
    .at(-1);
  return child?.item.renderedValue === null || !child
    ? 1
    : child.item.renderedValue + 1;
}

function crossFamilyBoundaries(
  edits: ReturnType<typeof indentation>,
  index: number,
  created: readonly CreatedListBody[],
  last = index,
): void {
  const { model } = edits;
  const parent = indentParent(model, index);
  if (parent === null || model.items[parent].group === model.items[index].group)
    return;
  const from = ownedRange(model, parent, created).to;
  const to = model.items[index].prefix.full.from;
  const gap = listScopeText(model, index, from, to);
  const gapMatch = /\n[ \t]*\n/.exec(gap);
  const endLine = model.source.lineAt(from);
  const endOrigin = model.containerLine(index, endLine.number).origin;
  const trailingBlank =
    endLine.number > model.items[parent].lineNumber &&
    !model.source.sliceString(endOrigin, endLine.to).trim() &&
    !created.some((record) => record.lineFrom === endLine.from);
  if (gapMatch || trailingBlank) {
    const blank = trailingBlank
      ? endLine
      : model.source.line(endLine.number + 1);
    edits.extra.push({
      from: model.source.line(blank.number - 1).to,
      to: blank.to,
      insert: "",
    });
  }
  const end = ownedRange(model, last, created).to;
  if (
    /^\n(?:[ \t]*\n)*[ \t]*\S/.test(
      listScopeText(model, index, end, model.source.length),
    )
  )
    edits.extra.push({
      from: end,
      to: end,
      insert: ("\n" + listContainerPrefix(model, index)).repeat(
        model.items[index].prefix.taskToken ? 1 : 2,
      ),
    });
}

function additionalParagraphTab(
  model: ListModel,
  row: ListBodyRow,
  selection: ListSelection,
  excluded: readonly SourceRange[],
  created: readonly CreatedListBody[],
): ListEditPlan | null {
  const rows = model.rows.filter(
    (value) =>
      value.item === row.item &&
      value.kind === "additional" &&
      value.syntax.from === row.syntax.from,
  );
  if (!rows.length) rows.push(row);
  const first = rows[0];
  const last = rows.at(-1)!;
  const parent = model.items.findLastIndex(
    (item) => item.parent === row.item && item.owned.to < first.line.from,
  );
  if (
    parent < 0 ||
    model.rows.some(
      (value) =>
        value.item === row.item &&
        value.line.from > model.items[parent].owned.to &&
        value.line.to < first.line.from,
    ) ||
    model.opaque.some(
      (leaf) =>
        leaf.item === row.item &&
        leaf.owned.to > model.items[parent].owned.to &&
        leaf.owned.from < first.line.from,
    )
  )
    return literalTab(model, selection, row, excluded);

  const following = [
    ...model.rows
      .filter((value) => value.item === row.item)
      .map((value) => value.line.from),
    ...model.opaque
      .filter((leaf) => leaf.item === row.item)
      .map((leaf) => leaf.owned.from),
    ownedRange(model, row.item, created).to + 1,
  ].filter((from) => from > last.line.to);
  const boundary = Math.min(...following);
  let to = last.line.to;
  for (const [index, child] of model.items.entries()) {
    const end = ownedRange(model, index, created).to;
    if (
      child.parent === row.item &&
      child.prefix.full.from > to &&
      end < boundary
    )
      to = end;
  }
  if (externalWithin(model, { from: first.line.from, to }, excluded))
    return null;

  const target = listScopeColumn(
    model,
    parent,
    model.items[parent].syntaxIndentColumns,
    row.item,
  );
  const initial = structuralColumns(model, row.item, first.lineNumber, created);
  const edits = indentation(model, created);
  edits.move(
    row.item,
    first.line.from,
    to,
    target - initial,
    first.body.from === first.body.to,
  );
  for (const body of rows) {
    const delimiter = listBodyDelimiter(model, body);
    const text = model.source.sliceString(body.body.from, body.body.to);
    if (
      delimiter &&
      !listBodyNeedsDelimiter(text) &&
      !text.startsWith("\u200b")
    )
      edits.extra.push({
        ...delimiter,
        insert: "",
      });
  }

  const preceding = [
    ...model.rows.map((value) => ({ item: value.item, to: value.line.to })),
    ...model.opaque.map((leaf) => ({ item: leaf.item, to: leaf.owned.to })),
  ]
    .filter((value) => value.to < first.line.from)
    .sort((left, right) => left.to - right.to)
    .at(-1);
  if (
    preceding &&
    model.items[preceding.item].depth > model.items[parent].depth
  ) {
    // Keep the new paragraph at the direct child when its preceding list ends deeper.
    for (
      let number = model.source.lineAt(preceding.to).number + 1;
      number < first.lineNumber;
      number += 1
    ) {
      const line = model.source.line(number);
      const origin = model.containerLine(row.item, number).origin;
      edits.extra.push({
        from: origin,
        to: line.to,
        insert: " ".repeat(target),
      });
    }
  }

  const lastNumber = model.source.lineAt(to).number;
  let tailTo = model.source.length;
  for (let number = lastNumber + 1; number <= model.source.lines; number += 1) {
    const line = model.source.line(number);
    if (
      model.source
        .sliceString(model.containerLine(row.item, number).origin, line.to)
        .trim()
    ) {
      tailTo = line.from;
      break;
    }
  }
  const tailBody = created
    .filter(
      (record) =>
        record.ownerFrom === model.items[row.item].prefix.full.from &&
        to < record.lineFrom &&
        record.lineFrom <= tailTo,
    )
    .sort((left, right) => left.lineFrom - right.lineFrom)[0];
  const separatorTo = tailBody?.lineFrom ?? tailTo;
  if (
    (model.source.sliceString(to, separatorTo).match(/\n/g) ?? []).length < 2
  ) {
    const prefix = listContainerPrefix(model, row.item, lastNumber);
    // Separate the moved paragraph before an existing parent empty body.
    edits.extra.push({
      from: to,
      to: tailBody ? to : tailTo,
      insert: tailBody
        ? "\n" + prefix
        : "\n" +
          joinListContainerPrefix(prefix, " ".repeat(initial)) +
          "\n" +
          (tailTo === model.source.length ? prefix : ""),
    });
  }
  const result = finishMovement(
    edits,
    selection,
    excluded,
    created,
    (record, owner) =>
      owner === row.item &&
      first.line.from <= record.lineFrom &&
      record.lineFrom <= to
        ? parent
        : owner,
  );
  if (!result || selection.head !== to) return result;
  // A caret at the paragraph end stays before the newly inserted separator.
  const head = ChangeSet.of(result.changes, model.source.length).mapPos(to, -1);
  return { ...result, selection: { anchor: head, head } };
}

function caretTab(
  model: ListModel,
  row: ListBodyRow,
  selection: ListSelection,
  excluded: readonly SourceRange[],
  created: readonly CreatedListBody[],
): ListEditPlan | null {
  if (selection.head > row.body.from)
    return literalTab(model, selection, row, excluded);
  if (row.kind === "additional")
    return additionalParagraphTab(model, row, selection, excluded, created);
  const index = row.item;
  const delta = movementDelta(model, index, "tab");
  if (delta === null || delta === 0)
    return literalTab(model, selection, row, excluded);
  const item = model.items[index];
  const edits = indentation(model, created);
  const marker = model.source.line(item.lineNumber);
  edits.move(index, marker.from, marker.to, delta);
  const following = model.source.line(
    item.lineNumber + (item.lineNumber < model.source.lines ? 1 : 0),
  );
  const nextBody = bodyRow(model, following.to, created);
  const continuations =
    row.kind === "continuation"
      ? model.rows.filter(
          (value) => value.item === index && value.kind === "continuation",
        )
      : nextBody?.item === index && nextBody.kind === "continuation"
        ? [nextBody]
        : [];
  if (
    row.kind === "continuation" &&
    !continuations.some((value) => value.line.from === row.line.from)
  )
    continuations.push(row);
  for (const continuation of continuations) {
    if (externalWithin(model, continuation.line, excluded)) return null;
    edits.move(index, continuation.line.from, continuation.line.to, delta);
  }
  if (item.renderedValue !== null) {
    const parent = indentParent(model, index)!;
    const first = orderedIndentStart(model, parent);
    edits.numbers.set(index, first);
    edits.numberBodies.set(
      index,
      continuations.length
        ? {
            from: continuations[0].line.from,
            to: continuations.at(-1)!.line.to,
          }
        : null,
    );
    const child = model.items.findIndex(
      (value) =>
        value.parent === index && value.lineNumber === item.lineNumber + 1,
    );
    if (child >= 0 && model.items[child].renderedValue !== null) {
      if (
        externalWithin(
          model,
          model.source.line(model.items[child].lineNumber),
          excluded,
        )
      )
        return null;
      const childItem = model.items[child];
      edits.move(
        child,
        childItem.owned.from,
        model.source.line(childItem.lineNumber).to,
        listScopeColumn(
          model,
          index,
          item.prefix.indentColumns + delta,
          child,
          childItem.lineNumber,
        ) - childItem.prefix.indentColumns,
      );
      edits.numbers.set(child, first + 1);
    }
    if (model.items[parent].group === item.group) edits.tail(index, -1);
  }
  crossFamilyBoundaries(edits, index, created);
  const parent = indentParent(model, index)!;
  const newColumn =
    item.syntaxIndentColumns +
    delta +
    (item.renderedValue === null
      ? 0
      : String(orderedSourceValue(edits.numbers.get(index)!)).length -
        (item.prefix.markerText.length - 1));
  const result = finishMovement(
    edits,
    selection,
    excluded,
    created,
    (record, owner) => {
      if (
        owner !== index ||
        record.kind === "continuation" ||
        continuations.some((value) => value.line.from === record.lineFrom)
      )
        return owner;
      const column = markdownColumns(
        model.source.sliceString(
          model.containerLine(
            owner,
            model.source.lineAt(record.lineFrom).number,
          ).origin,
          record.bodyFrom,
        ),
      );
      return column < newColumn ? parent : owner;
    },
  );
  if (!result || selection.head !== row.body.to) return result;
  // A new separator follows the body; it must not receive the body's caret.
  const head = ChangeSet.of(result.changes, model.source.length).mapPos(
    selection.head,
    -1,
  );
  return { ...result, selection: { anchor: head, head } };
}

function caretOutdent(
  model: ListModel,
  row: ListBodyRow,
  selection: ListSelection,
  excluded: readonly SourceRange[],
  created: readonly CreatedListBody[],
): ListEditPlan | null {
  const item = model.items[row.item];
  const edits = indentation(model, created);
  const owned = ownedRange(model, row.item, created);
  const emptyRoot = !item.containerPath.length && row.kind === "marker" &&
    row.body.from === row.body.to;
  if (row.kind !== "marker") {
    const indent = /^[ \t]*/.exec(
      model.source.sliceString(
        model.containerLine(row.item, row.lineNumber).origin,
        row.line.to,
      ),
    )![0];
    if (!indent) return null;
    // An additional paragraph's continuation rows form one body block.
    const rows = model.rows.filter(
      (value) =>
        value.item === row.item &&
        value.kind === row.kind &&
        value.syntax.from === row.syntax.from,
    );
    if (!rows.length) rows.push(row);
    let to = rows.at(-1)!.line.to;
    const following = [
      ...model.rows
        .filter((value) => value.item === row.item)
        .map((value) => value.line.from),
      ...model.opaque
        .filter((leaf) => leaf.item === row.item)
        .map((leaf) => leaf.owned.from),
      owned.to + 1,
    ].filter((from) => from > to);
    const boundary = Math.min(...following);
    for (const child of model.items) {
      if (
        child.parent === row.item &&
        child.prefix.full.from > to &&
        child.owned.to < boundary
      )
        to = child.owned.to;
    }
    if (externalWithin(model, { from: rows[0].line.from, to }, excluded))
      return null;
    edits.move(
      row.item,
      rows[0].line.from,
      to,
      -(markerColumn(model, row.item) - item.prefix.indentColumns),
      row.body.from === row.body.to,
    );
    return finishMovement(
      edits,
      selection,
      excluded,
      created,
      (record, owner) => {
        if (
          owner !== row.item ||
          record.kind !== "additional" ||
          record.lineFrom < rows[0].line.from ||
          record.lineFrom > to
        )
          return owner;
        const number = model.source.lineAt(record.lineFrom).number;
        const column = edits.structure(row.item, number);
        let target: number | null = owner;
        while (
          target !== null &&
          listScopeColumn(
            model,
            target,
            model.items[target].syntaxIndentColumns,
            row.item,
            number,
          ) > column
        )
          target = model.items[target].parent;
        return target;
      },
    );
  }
  if (externalWithin(model, owned, excluded)) return null;
  if (
    item.parent !== null &&
    model.items[item.parent].lineNumber === item.lineNumber
  ) {
    edits.paragraphs.add(row.item);
    if (item.lineNumber < model.source.lines)
      edits.move(
        row.item,
        model.source.line(item.lineNumber + 1).from,
        owned.to,
        -(markerColumn(model, row.item) - item.prefix.indentColumns),
      );
    return finishMovement(
      edits,
      selection,
      excluded,
      created,
      (_record, owner) => (owner === row.item ? item.parent : owner),
    );
  }
  if (item.parent !== null) {
    const parent = model.items[item.parent];
    edits.move(
      row.item,
      owned.from,
      owned.to,
      movementDelta(model, row.item, "shift-tab")!,
    );
    if (item.renderedValue !== null && parent.renderedValue !== null) {
      edits.numbers.set(row.item, parent.renderedValue + 1);
      edits.tail(item.parent, 1);
      edits.tail(row.item, -item.renderedValue);
      const firstChild = model.items.find(
        (value) =>
          value.parent === row.item && value.lineNumber === item.lineNumber + 1,
      );
      if (firstChild?.renderedValue !== null && firstChild) {
        const siblings = model.groups[item.group].items;
        const before = model.source.line(item.lineNumber - 1).to;
        if (
          siblings.indexOf(row.item) > 0 &&
          listScopeText(model, row.item, before, item.prefix.full.from).length <
            2
        )
          edits.extra.push({
            from: item.prefix.full.from,
            to: item.prefix.full.from,
            insert: "\n" + listContainerPrefix(model, row.item),
          });
        const next = siblings[siblings.indexOf(row.item) + 1];
        if (
          next !== undefined &&
          listScopeText(
            model,
            row.item,
            owned.to,
            model.items[next].prefix.full.from,
          ).length < 2
        )
          edits.extra.push({
            from: owned.to,
            to: owned.to,
            insert: "\n" + listContainerPrefix(model, row.item),
          });
      }
    }
  } else {
    edits.paragraphs.add(row.item);
    if (item.lineNumber < model.source.lines)
      edits.move(
        row.item,
        model.source.line(item.lineNumber + 1).from,
        owned.to,
        -(markerColumn(model, row.item) - item.prefix.indentColumns),
      );
    const inlineContainer = model
      .containerLine(row.item, item.lineNumber)
      .ancestors.some(
        (part) =>
          part.kind === "list" &&
          part.prefix !== null &&
          part.prefix.from >= row.line.from,
      );
    const previousLine =
      item.lineNumber > 1 ? model.source.line(item.lineNumber - 1) : null;
    const precedingGap =
      previousLine !== null &&
      /^[ \t]*$/.test(
        model.source.sliceString(
          model.containerLine(row.item, previousLine.number).origin,
          previousLine.to,
        ),
      );
    if (previousLine && !inlineContainer && !precedingGap)
      edits.extra.push({
        from: item.prefix.full.from,
        to: item.prefix.full.from,
        insert: "\n" + listContainerPrefix(model, row.item),
      });
    // An empty parent becomes a paragraph *before* its promoted children.
    // Reuse an authored separator, leaving the end of the subtree untouched.
    const boundary = emptyRoot ? row.line.to : owned.to;
    let count = 0;
    if (emptyRoot) {
      if (row.lineNumber < model.source.lines && model.source.line(row.lineNumber + 1).length) count = 1;
    } else if (row.body.from === row.body.to) count = 1;
    else if (item.prefix.kind === "ordered") count = 2;
    else if (owned.to > row.line.to) count = 1;
    if (count && boundary < model.source.length && !inlineContainer)
      edits.extra.push({
        from: boundary,
        to: boundary,
        insert: ("\n" + listContainerPrefix(model, row.item)).repeat(count),
      });
    // Removing the first empty marker leaves the original start number in place.
    const removesFirstEmpty =
      row.body.from === row.body.to && model.groups[item.group].items[0] === row.item;
    edits.tail(row.item, removesFirstEmpty ? -1 : -2);
  }
  const result = finishMovement(
    edits,
    selection,
    excluded,
    created,
    (_record, owner) =>
      item.parent === null && owner === row.item ? null : owner,
  );
  if (
    result &&
    item.parent === null &&
    row.body.from === row.body.to &&
    (emptyRoot || item.owned.to === row.line.to)
  ) {
    let caret = ChangeSet.of(result.changes, model.source.length).mapPos(
      item.prefix.full.to,
      -1,
    );
    // Paragraph anchors occur every two line breaks. Keep an odd separator
    // after the caret, in agreement with partitionParagraphRun on reload.
    if (emptyRoot && row.line.to < model.source.length) {
      let start = row.lineNumber - 1;
      while (start > 0 && !model.source.line(start).length) start--;
      const breaks = row.lineNumber - Math.max(1, start);
      if (breaks >= 3 && breaks % 2) caret--;
    }
    return {
      ...result,
      selection: {
        anchor: caret,
        head: caret,
      },
    };
  }
  return result;
}

function numberRangeMovement(
  edits: ReturnType<typeof indentation>,
  movements: ReadonlyMap<number, number | null>,
  operation: Operation,
  created: readonly CreatedListBody[],
): void {
  const { model } = edits;
  const parents = new Map<number, number | null>();
  const affected = new Set<number>();
  for (const index of movements.keys()) {
    affected.add(model.items[index].group);
    const parent = model.items[index].parent;
    if (operation === "shift-tab" && parent !== null)
      affected.add(model.items[parent].group);
  }
  model.items.forEach((item, index) => {
    let parent = item.parent;
    if (movements.has(index)) {
      if (operation === "tab") {
        const previous = indentParent(model, index)!;
        parent = movements.has(previous) ? parents.get(previous)! : previous;
      } else parent = model.items[item.parent!].parent;
    } else if (operation === "shift-tab") {
      for (const moved of movements.keys()) {
        if (moved >= index || model.items[moved].parent !== item.parent)
          continue;
        if (!samePath(model, moved, index)) continue;
        const column = listScopeColumn(
          model,
          moved,
          model.items[moved].syntaxIndentColumns + movements.get(moved)!,
          index,
          item.lineNumber,
        );
        if (item.prefix.indentColumns >= column) parent = moved;
      }
    }
    parents.set(index, parent);
  });
  const descendsFrom = (owner: number, ancestor: number): boolean => {
    for (let at: number | null = owner; at !== null; at = parents.get(at)!)
      if (at === ancestor) return true;
    return false;
  };
  const subtreeEnd = (index: number): number => {
    let end = model.source.line(model.items[index].lineNumber).to;
    for (const row of model.rows)
      if (descendsFrom(row.item, index)) end = Math.max(end, row.line.to);
    for (const leaf of model.opaque)
      if (descendsFrom(leaf.item, index)) end = Math.max(end, leaf.owned.to);
    for (const record of created) {
      const owner = model.items.findIndex(
        (item) => item.prefix.full.from === record.ownerFrom,
      );
      if (owner >= 0 && descendsFrom(owner, index))
        end = Math.max(end, model.source.lineAt(record.lineFrom).to);
    }
    return end;
  };
  const children = new Map<number | null, number[]>();
  model.items.forEach((_item, index) => {
    const parent = parents.get(index)!;
    children.set(parent, [...(children.get(parent) ?? []), index]);
  });
  for (const siblings of children.values()) {
    const groups: number[][] = [];
    for (const index of siblings) {
      const previous = groups.at(-1)?.at(-1);
      const item = model.items[index];
      const end = previous === undefined ? 0 : subtreeEnd(previous);
      const gap = listScopeText(
        model,
        index,
        Math.min(end, item.prefix.full.from),
        item.prefix.full.from,
      );
      if (
        previous !== undefined &&
        sameContainer(model, previous, index) &&
        model.groups[model.items[previous].group].family ===
          model.groups[item.group].family &&
        /^\s*$/.test(gap) &&
        !/\n\n\n/.test(gap)
      )
        groups.at(-1)!.push(index);
      else groups.push([index]);
    }
    for (const group of groups) {
      const first = model.items[group[0]];
      if (
        first.renderedValue === null ||
        !group.some(
          (index) =>
            affected.has(model.items[index].group) ||
            parents.get(index) !== model.items[index].parent,
        )
      )
        continue;
      const crossFamilyRemaining =
        operation === "tab" &&
        !group.some((index) => movements.has(index)) &&
        [...movements.keys()].some(
          (index) =>
            model.items[index].group === first.group &&
            model.items[indentParent(model, index)!].group !== first.group,
        );
      if (crossFamilyRemaining) continue;
      const start =
        (operation === "tab" && movements.has(group[0])) ||
        (parents.get(group[0]) !== first.parent && !movements.has(group[0]))
          ? 1
          : first.prefix.orderedValue!;
      group.forEach((index, offset) =>
        edits.numbers.set(index, start + offset),
      );
    }
  }
}

function rangeIndent(
  model: ListModel,
  selection: ListSelection,
  operation: Operation,
  excluded: readonly SourceRange[],
  created: readonly CreatedListBody[],
): ListEditPlan | null {
  const from = Math.min(selection.anchor, selection.head);
  const to = Math.max(selection.anchor, selection.head);
  if (externalWithin(model, { from, to }, excluded)) return null;
  const selected = model.items
    .map((item, index) => ({ item, index }))
    .filter(({ item, index }) => {
      const line = model.source.line(item.lineNumber);
      if (
        model.items.some(
          (other, otherIndex) =>
            otherIndex > index &&
            other.lineNumber === item.lineNumber &&
            other.prefix.full.from <= from,
        )
      )
        return false;
      return item.prefix.full.from < to && from <= line.to;
    });
  const selectedIndexes = new Set(selected.map(({ index }) => index));
  const roots = selected.filter(({ item }) => {
    for (
      let parent = item.syntaxParent;
      parent !== null;
      parent = model.items[parent].syntaxParent
    )
      if (selectedIndexes.has(parent)) return false;
    return true;
  });
  if (!roots.length) {
    const row = bodyRow(model, from, created);
    return operation === "tab" && row
      ? literalTab(model, selection, row, excluded)
      : null;
  }
  if (
    operation === "shift-tab" &&
    roots.length === 1 &&
    roots[0].item.parent !== null &&
    model.items[roots[0].item.parent].lineNumber === roots[0].item.lineNumber
  ) {
    const row = model.rows.find(
      (row) => row.item === roots[0].index && row.kind === "marker",
    )!;
    return caretOutdent(model, row, selection, excluded, created);
  }
  if (
    roots.some(({ index }) =>
      externalWithin(model, ownedRange(model, index, created), excluded),
    )
  )
    return null;
  let ordinary = false;
  for (
    let number = model.source.lineAt(from).number;
    number <= model.source.lineAt(to).number;
    number += 1
  ) {
    const line = model.source.line(number);
    if (line.from >= to || !line.text.trim()) continue;
    if (
      !roots.some(
        ({ item, index }) =>
          item.owned.from <= model.containerLine(index, number).origin &&
          line.to <= item.owned.to,
      )
    )
      ordinary = true;
  }
  const movements = new Map<number, number | null>();
  for (const { index } of roots) {
    const parent = operation === "tab" ? indentParent(model, index) : null;
    movements.set(
      index,
      parent !== null && movements.has(parent)
        ? movements.get(parent)!
        : movementDelta(model, index, operation),
    );
  }
  if (
    ordinary ||
    [...movements.values()].some((delta) => delta === null || delta === 0)
  ) {
    const row = listBodyAt(model, from);
    return operation === "tab"
      ? literalTab(
          model,
          selection,
          row?.kind === "marker" ? row : null,
          excluded,
        )
      : null;
  }
  const edits = indentation(model, created);
  for (const { index } of roots) {
    const owned = ownedRange(model, index, created);
    edits.move(index, owned.from, owned.to, movements.get(index)!);
  }
  numberRangeMovement(edits, movements, operation, created);
  if (operation === "tab")
    roots.forEach(({ index }, ordinal) => {
      const parent = indentParent(model, index);
      if (parent !== null && !movements.has(parent)) {
        let last = index;
        for (const candidate of roots.slice(ordinal + 1)) {
          if (candidate.item.parent !== model.items[index].parent) break;
          last = candidate.index;
        }
        crossFamilyBoundaries(edits, index, created, last);
      }
    });
  return finishMovement(edits, selection, excluded, created);
}

export function planListIndent(
  model: ListModel,
  selection: ListSelection,
  operation: Operation,
  createdBodies: readonly CreatedListBody[] = [],
  excluded: readonly SourceRange[] = [],
): ListEditPlan | null {
  if (selection.anchor !== selection.head)
    return rangeIndent(model, selection, operation, excluded, createdBodies);
  const row = bodyRow(model, selection.head, createdBodies);
  if (!row || externalWithin(model, row.line, excluded)) return null;
  return operation === "tab"
    ? caretTab(model, row, selection, excluded, createdBodies)
    : caretOutdent(model, row, selection, excluded, createdBodies);
}
