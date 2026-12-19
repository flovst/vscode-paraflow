import { ChangeSet } from "@codemirror/state";
import type { ListModel, SourceRange } from "./model";
import {
  finishListPlan,
  rewriteStructuralIndent,
  listContainerPrefix,
  joinListContainerPrefix,
  listScopeText,
  listScopeColumn,
  listPrefixText,
  listOpaqueInScope,
} from "./editPlan";
import type { CreatedListBody, ListChange, ListEditPlan } from "./editPlan";
import { markdownColumns } from "./prefix";
import { listBodyAt } from "./sourceModel";

function paragraphIndent(
  model: ListModel,
  index: number | null,
  scope: number,
): string {
  if (index === null) return "";
  return " ".repeat(
    listScopeColumn(
      model,
      index,
      model.items[index].syntaxIndentColumns,
      scope,
    ),
  );
}

/** Keep existing tab bytes whenever they fit within the new structural columns. */
function shiftedIndent(indent: string, delta: number): string {
  const target = Math.max(0, markdownColumns(indent) + delta);
  let kept = 0;
  let columns = 0;
  while (kept < indent.length) {
    const next = columns + (indent[kept] === "\t" ? 4 - (columns % 4) : 1);
    if (next > target) break;
    columns = next;
    kept += 1;
  }
  return indent.slice(0, kept) + " ".repeat(target - columns);
}

export function planListBackspace(
  model: ListModel,
  position: number,
  _createdBodies: readonly CreatedListBody[] = [],
  excluded: readonly SourceRange[] = [],
): ListEditPlan | null {
  const row = listBodyAt(model, position);
  if (!row || row.kind !== "marker" || position !== row.body.from) return null;
  const { source, items } = model;
  const index = row.item;
  const item = items[index];
  const line = source.line(item.lineNumber);
  const origin = model.containerLine(index, line.number).origin;
  const scopeText = (from: number, to: number) =>
    listScopeText(model, index, from, to);
  const siblings = model.groups[item.group].items;
  const ordinal = siblings.indexOf(index);
  const previous = ordinal > 0 ? siblings[ordinal - 1] : null;
  const next = siblings[ordinal + 1] ?? null;
  const nested = item.parent !== null;
  const owner = previous ?? item.parent;
  const outer = listContainerPrefix(model, index);
  const physical = item.prefix.indentText;
  const structuralColumns = item.syntaxIndentColumns;
  let precedingLine = line.number - 1;
  while (
    precedingLine > 0 &&
    /^[ \t]*$/.test(
      scopeText(source.line(precedingLine).from, source.line(precedingLine).to),
    )
  )
    precedingLine -= 1;
  const beforeFrom = precedingLine > 0 ? source.line(precedingLine).to : 0;
  const before = scopeText(beforeFrom, line.from);
  const blankBefore = (before.match(/\n/g)?.length ?? 0) >= 2;
  const reclassified = !nested && physical.length > 0 && before === "\n\n\n";
  const desired = reclassified ? "" : paragraphIndent(model, owner, index);
  const children = items.flatMap((child, childIndex) =>
    child.parent === index ? [childIndex] : [],
  );
  const ownedRows = model.rows.filter(
    (body) => body.item === index && body.kind !== "marker",
  );
  const ownedOpaque = model.opaque.filter((leaf) => leaf.item === index);
  const blocks = [
    ...children.map((child) => ({
      from: items[child].prefix.full.from,
      to: items[child].owned.to,
      kind: "descendant",
    })),
    ...ownedRows.map((body) => ({
      from: body.line.from,
      to: body.line.to,
      kind: body.kind,
    })),
    ...ownedOpaque.map((leaf) => ({
      from: leaf.owned.from,
      to: leaf.owned.to,
      kind: "opaque",
    })),
  ].sort((left, right) => left.from - right.from);
  const first = blocks[0];
  const firstGap = first ? scopeText(line.to, first.from) : "";
  const firstNewlines = firstGap.match(/\n/g)?.length ?? 0;
  let endLine = source.lineAt(Math.max(line.to, item.owned.to));
  while (
    endLine.number > line.number &&
    scopeText(endLine.from, endLine.to).trim() === ""
  )
    endLine = source.line(endLine.number - 1);
  const atEnd = /^[\n \t]*$/.test(scopeText(endLine.to, source.length));
  const changes: ListChange[] = [];
  const insertedText = (from: number, text: string): string => {
    const existing = source.sliceString(source.lineAt(from).from, from);
    return joinListContainerPrefix(existing, text)
      .slice(existing.length)
      .replace(
        /\n([ \t]*)/g,
        (_newline, indent: string) =>
          "\n" + joinListContainerPrefix(outer, indent),
      );
  };
  const replace = (from: number, to: number, insert: string): void => {
    if (from === line.from && to <= line.to) from = origin;
    if (insert.includes("\n") && to === source.lineAt(to).from)
      to = model.containerLine(index, source.lineAt(to).number).origin;
    insert = insertedText(from, insert);
    if (source.sliceString(from, to) !== insert)
      changes.push({ from, to, insert });
  };
  const shiftOwned = (delta: number, afterLine = line.number): void => {
    if (delta === 0) return;
    for (let number = afterLine + 1; number <= endLine.number; number += 1) {
      const ownedLine = source.line(number);
      const insideOpaque = model.opaque.some(
        (leaf) =>
          listOpaqueInScope(model, index, leaf) &&
          leaf.owned.from <= ownedLine.from &&
          ownedLine.to <= leaf.owned.to,
      );
      const ownedOrigin = model.containerLine(index, number).origin;
      const text = source.sliceString(ownedOrigin, ownedLine.to);
      if (/^[ \t]*$/.test(text) && !insideOpaque) continue;
      const indent = /^[ \t]*/.exec(text)![0];
      replace(
        ownedOrigin,
        ownedOrigin + indent.length,
        insideOpaque
          ? rewriteStructuralIndent(indent, structuralColumns, delta)
          : shiftedIndent(indent, delta),
      );
    }
  };
  let caret: number;
  const empty = row.body.from === row.body.to;
  if (empty && first && blocks.every((block) => block.kind === "descendant")) {
    const child = items[children[0]];
    const needsSeparation =
      precedingLine > 0 &&
      child.prefix.orderedValue !== null &&
      child.prefix.orderedValue !== 1 &&
      (nested ||
        previous === null ||
        items[previous].prefix.orderedValue === null) &&
      !blankBefore &&
      firstNewlines === 1;
    const inlineAncestor = item.containerPath.some(
      (part) =>
        part.kind === "list" &&
        source.lineAt(part.syntax.from).number === line.number,
    );
    if (inlineAncestor) {
      const prefix = listPrefixText(model, children[0]).slice(
        child.prefix.indentText.length,
      );
      replace(origin, child.prefix.full.to, prefix);
      shiftOwned(
        item.prefix.indentColumns -
          listScopeColumn(
            model,
            children[0],
            child.prefix.indentColumns,
            index,
          ),
        child.lineNumber,
      );
      caret = origin + prefix.length;
    } else {
      if (needsSeparation) replace(origin, line.to, "");
      else replace(line.from, line.to + 1, "");
      shiftOwned(
        item.prefix.indentColumns -
          listScopeColumn(
            model,
            children[0],
            child.prefix.indentColumns,
            index,
          ),
      );
      caret = ChangeSet.of(changes, source.length).mapPos(
        child.prefix.full.to,
        1,
      );
    }
  } else if (empty) {
    let text: string;
    let offset: number;
    if (!nested) {
      if (siblings.length === 1) {
        text = "";
        offset = 0;
      } else if (previous === null) {
        text = /^\n[ \t]*\n/.test(scopeText(line.to, source.length))
          ? ""
          : "\n";
        offset = 0;
      } else {
        const leading = blankBefore ? "" : "\n";
        text = `${leading}${desired}${atEnd || /\n[ \t]*\n/.test(scopeText(line.to, next === null ? source.length : items[next].prefix.full.from)) ? "" : "\n"}`;
        offset = leading.length + desired.length;
      }
    } else if (previous === null) {
      text = `${physical}\n${physical}\n${physical}`;
      offset = physical.length * 2 + 1;
    } else {
      text = `${physical}\n${desired}${atEnd ? "" : `\n${physical}`}`;
      offset = physical.length + desired.length + 1;
    }
    if (nested) {
      const previousLine =
        line.number > 1
          ? scopeText(
              source.line(line.number - 1).from,
              source.line(line.number - 1).to,
            )
          : null;
      if (
        previousLine !== null &&
        /^[ \t]*$/.test(previousLine) &&
        text.startsWith(`${physical}\n`)
      ) {
        text = text.slice(physical.length + 1);
        offset -= physical.length + 1;
      }
      const after = scopeText(line.to, source.length);
      if (/^\n[ \t]*\n/.test(after) && text.endsWith(`\n${physical}`))
        text = text.slice(0, -(physical.length + 1));
    }
    replace(line.from, line.to, text);
    shiftOwned(markdownColumns(desired) - structuralColumns);
    caret = origin + insertedText(origin, text.slice(0, offset)).length;
  } else {
    let prefix = desired;
    if (!reclassified && owner !== null && !blankBefore) {
      const keepPhysical =
        nested &&
        (previous !== null ||
          atEnd ||
          (first && (first.kind !== "descendant" || firstNewlines !== 1)));
      prefix = `${keepPhysical ? physical : ""}\n${desired}`;
    }
    replace(line.from, row.body.from, prefix);
    if (reclassified) replace(beforeFrom, line.from, "\n\n");
    shiftOwned(markdownColumns(desired) - structuralColumns);
    if (nested && first && first.kind !== "continuation") {
      let separator: string;
      if (first.kind === "additional") separator = `\n${desired}\n`;
      else if (firstNewlines === 1)
        separator = previous !== null ? firstGap : "\n\n";
      else
        separator =
          previous !== null && (before.match(/\n/g)?.length ?? 0) === 2
            ? firstGap
            : `\n${physical}\n`;
      replace(line.to, first.from, separator);
    }
    if (next !== null) {
      const followingFrom = items[next].prefix.full.from;
      const followingGap = scopeText(endLine.to, followingFrom);
      let separator: string;
      if (reclassified) separator = "\n\n\n";
      else if (!nested)
        separator =
          (followingGap.match(/\n/g)?.length ?? 0) >= 2 ? followingGap : "\n\n";
      else if (!first)
        separator = previous !== null ? `\n${physical}\n` : "\n\n";
      else
        separator =
          previous === null &&
          blocks.every((block) => block.kind === "descendant") &&
          blocks.length > 1 &&
          firstNewlines === 1
            ? "\n\n"
            : `\n${physical}\n`;
      replace(endLine.to, followingFrom, separator);
    }
    caret = ChangeSet.of(changes, source.length).mapPos(row.body.from, 1);
  }
  const boundaries = [
    ...excluded,
    ...model.opaque
      .filter((leaf) => leaf.kind === "external")
      .map((leaf) => leaf.owned),
  ];
  if (
    changes.some((change) =>
      boundaries.some((range) => {
        return change.from === change.to
          ? range.from <= change.from && change.from <= range.to
          : change.from < range.to && range.from < change.to;
      }),
    )
  )
    return null;
  const created: CreatedListBody[] = [];
  if (
    empty &&
    !(first && blocks.every((block) => block.kind === "descendant")) &&
    owner !== null
  ) {
    const changeSet = ChangeSet.of(changes, source.length);
    const changed = changeSet.apply(source);
    const preserveMarkerRhythm =
      next !== null &&
      !blankBefore &&
      !/^\n[ \t]*\n/.test(scopeText(line.to, items[next].prefix.full.from));
    created.push({
      lineFrom: changed.lineAt(caret).from,
      bodyFrom: caret,
      ownerFrom: changeSet.mapPos(items[owner].prefix.full.from),
      kind: "additional",
      ...(preserveMarkerRhythm ? { preserveMarkerRhythm: true } : {}),
    });
  }
  return finishListPlan(
    model,
    changes,
    { anchor: caret, head: caret },
    created,
    empty &&
      owner === null &&
      !(first && blocks.every((block) => block.kind === "descendant")) &&
      item.containerPath.at(-1)?.kind === "quote"
      ? {
          lineFrom: ChangeSet.of(changes, source.length)
            .apply(source)
            .lineAt(caret).from,
          bodyFrom: caret,
          ownerFrom: ChangeSet.of(changes, source.length).mapPos(
            item.containerPath.at(-1)!.syntax.from,
            -1,
          ),
          kind: "paragraph",
        }
      : null,
  );
}
