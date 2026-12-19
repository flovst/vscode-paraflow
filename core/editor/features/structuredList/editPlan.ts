import { ChangeSet } from "@codemirror/state";
import type { ListModel, ListOpaqueLeaf, SourceRange } from "./model";
import { markdownColumns } from "./prefix";
import type { CreatedQuoteBody } from "../quote/editPlan";

export interface ListChange extends SourceRange {
  readonly insert: string;
}

export interface ListSelection {
  readonly anchor: number;
  readonly head: number;
}

export interface CreatedListBody {
  readonly lineFrom: number;
  readonly bodyFrom: number;
  readonly ownerFrom: number;
  readonly kind: "continuation" | "additional";
  readonly preserveMarkerRhythm?: true;
}

export interface ListEditPlan {
  readonly changes: readonly ListChange[];
  readonly selection: ListSelection;
  /** Records consumed by this operation, indexed in the immutable input array. */
  readonly consumedBodies?: readonly number[];
  /** Body metadata upserts keyed by lineFrom, in the changed document's coordinates. */
  readonly createdBodies: readonly CreatedListBody[];
  readonly outerQuoteBody: CreatedQuoteBody | null;
}

/** Places a structural column in the specified owner's source scope on the item line. */
export function listScopeColumn(
  model: ListModel,
  itemIndex: number,
  column: number,
  scopeItem: number,
  lineNumber = model.items[itemIndex].lineNumber,
): number {
  const line = model.source.line(lineNumber);
  const origin = model.containerLine(itemIndex, lineNumber).origin;
  const scope = model.containerLine(scopeItem, lineNumber).origin;
  return (
    markdownColumns(model.source.sliceString(line.from, origin)) +
    column -
    markdownColumns(model.source.sliceString(line.from, scope))
  );
}

/** Continues outer containers; existing-line promotion requests only the missing suffix. */
export function listContainerPrefix(
  model: ListModel,
  itemIndex: number,
  lineNumber = model.items[itemIndex].lineNumber,
  afterExisting = false,
): string {
  const item = model.items[itemIndex];
  const initial = model.containerLine(itemIndex, item.lineNumber);
  const current = model.containerLine(itemIndex, lineNumber);
  let text = "";
  let offset = current.line.from;
  let initialOffset = initial.line.from;
  for (let index = 0; index < initial.ancestors.length; index += 1) {
    const ancestor = initial.ancestors[index];
    if (!ancestor.prefix || ancestor.prefix.to > initial.origin) break;
    const actual = current.ancestors[index].prefix;
    if (ancestor.kind === "list") {
      const owner = model.items.findIndex(
        (entry) => entry.syntax.from === ancestor.syntax.from,
      );
      text += " ".repeat(
        markdownColumns(
          model.source.sliceString(
            initial.line.from,
            model.containerLine(owner, item.lineNumber).origin,
          ),
        ) +
          model.items[owner].syntaxIndentColumns -
          markdownColumns(
            model.source.sliceString(initial.line.from, initialOffset),
          ),
      );
    } else {
      text += actual
        ? model.source.sliceString(offset, actual.to)
        : model.source.sliceString(initialOffset, ancestor.prefix.to);
    }
    if (actual) {
      offset = actual.to;
      if (afterExisting) text = "";
    }
    initialOffset = ancestor.prefix.to;
  }
  return text;
}

/** Whitespace after a bare QuoteMark needs its own separator before list indentation. */
export function joinListContainerPrefix(prefix: string, body: string): string {
  return (
    prefix + (prefix.endsWith(">") && /^[ \t]/.test(body) ? " " : "") + body
  );
}

/** Reads a range after removing only the specified enclosing source slots. */
export function listScopeText(
  model: ListModel,
  itemIndex: number,
  from: number,
  to: number,
): string {
  let result = "";
  for (
    let number = model.source.lineAt(from).number;
    number <= model.source.lineAt(to).number;
    number += 1
  ) {
    const line = model.source.line(number);
    const origin = model.containerLine(itemIndex, number).origin;
    result += model.source.sliceString(
      Math.max(from, origin),
      Math.min(to, line.to),
    );
    if (line.to < to) result += "\n";
  }
  return result;
}

/** An ancestor's quote boundary does not make an inner list body opaque. */
export function listOpaqueInScope(
  model: ListModel,
  itemIndex: number,
  leaf: ListOpaqueLeaf,
): boolean {
  return !model.items[itemIndex].containerPath.some(
    (part) => part.kind === "quote" && part.syntax.from === leaf.syntax.from,
  );
}

/** Preserve literal body whitespace that would otherwise become Markdown indentation. */
export function listBodyNeedsDelimiter(body: string): boolean {
  const leading = /^[ \t]*/.exec(body)![0];
  return leading.includes("\t") || leading.length >= 4;
}

/** Markdown permits 0–999999999; repeated 1 markers retain the group's display sequence. */
export function orderedSourceValue(value: number): number {
  return value < 0 || value > 999999999 ? 1 : value;
}

/** Renders the exact existing style; only explicitly requested state/number changes. */
export function listPrefixText(
  model: ListModel,
  itemIndex: number,
  options: { orderedValue?: number; taskState?: " " | "x" | "X" } = {},
): string {
  const { prefix } = model.items[itemIndex];
  let text = model.source.sliceString(
    prefix.full.from,
    prefix.delimiter?.from ?? prefix.full.to,
  );
  if (options.taskState !== undefined) {
    const stateOffset = prefix.taskToken!.from - prefix.full.from + 1;
    text =
      text.slice(0, stateOffset) +
      options.taskState +
      text.slice(stateOffset + 1);
  }
  if (options.orderedValue !== undefined) {
    const from = prefix.indentText.length;
    text =
      text.slice(0, from) +
      orderedSourceValue(options.orderedValue) +
      text.slice(from + prefix.markerText.length - 1);
  }
  return text;
}

/** Only siblings after the operated item are normalized. */
export function orderedTailChanges(
  model: ListModel,
  itemIndex: number,
  delta: number,
): ListChange[] {
  const item = model.items[itemIndex];
  const group = model.groups[item.group];
  if (group.family !== "ordered") return [];
  return group.items
    .slice(group.items.indexOf(itemIndex) + 1)
    .flatMap((index) => {
      const sibling = model.items[index];
      const from = sibling.prefix.full.from + sibling.prefix.indentText.length;
      const to = from + sibling.prefix.markerText.length - 1;
      const insert = String(orderedSourceValue(sibling.renderedValue! + delta));
      if (model.source.sliceString(from, to) === insert) return [];
      return [
        { from, to, insert },
        ...ownedIndentChanges(model, index, insert.length - (to - from)),
      ];
    });
}

/** Keeps existing Tab bytes that still fit at the resulting Markdown column. */
export function shiftIndentColumns(indent: string, delta: number): string {
  const target = markdownColumns(indent) + delta;
  let offset = 0;
  let column = 0;
  while (offset < indent.length) {
    const next = column + (indent[offset] === "\t" ? 4 - (column % 4) : 1);
    if (next > target) break;
    column = next;
    offset += 1;
  }
  return indent.slice(0, offset) + " ".repeat(target - column);
}

/** Rewrites the outer structure while keeping literal body whitespace after it. */
export function rewriteStructuralIndent(
  indent: string,
  structuralColumns: number,
  delta: number,
): string {
  let offset = 0;
  let column = 0;
  while (offset < indent.length && column < structuralColumns) {
    column += indent[offset] === "\t" ? 4 - (column % 4) : 1;
    offset += 1;
  }
  const residual = Math.max(0, column - structuralColumns);
  return (
    shiftIndentColumns(indent.slice(0, offset), delta - residual) +
    " ".repeat(residual) +
    indent.slice(offset)
  );
}

/** Keeps owned structures relative to a marker whose numeric width changed. */
export function ownedIndentChanges(
  model: ListModel,
  itemIndex: number,
  delta: number,
  afterLineNumber = model.items[itemIndex].lineNumber,
): ListChange[] {
  if (delta === 0) return [];
  const item = model.items[itemIndex];
  const changes: ListChange[] = [];
  for (
    let number = afterLineNumber + 1;
    number <= model.source.lineAt(item.owned.to).number;
    number += 1
  ) {
    const line = model.source.line(number);
    const origin = model.containerLine(itemIndex, number).origin;
    const text = model.source.sliceString(origin, line.to);
    const indent = /^[ \t]*/.exec(text)![0];
    // Lazy continuation stays legal without introducing physical indentation.
    if (markdownColumns(indent) < item.syntaxIndentColumns) continue;
    if (
      text.trim() === "" &&
      !model.opaque.some(
        (leaf) =>
          listOpaqueInScope(model, itemIndex, leaf) &&
          leaf.owned.from <= line.from &&
          line.to <= leaf.owned.to,
      )
    )
      continue;
    changes.push({
      from: origin,
      to: origin + indent.length,
      insert: rewriteStructuralIndent(indent, item.syntaxIndentColumns, delta),
    });
  }
  return changes;
}

export function finishListPlan(
  model: ListModel,
  changes: readonly ListChange[],
  selection: ListSelection,
  createdBodies: readonly CreatedListBody[] = [],
  outerQuoteBody: CreatedQuoteBody | null = null,
): ListEditPlan {
  const sorted = [...changes].sort((left, right) => left.from - right.from);
  for (let index = 1; index < sorted.length; index += 1) {
    if (sorted[index - 1].to > sorted[index].from)
      throw new RangeError("List plan changes overlap");
  }
  ChangeSet.of(sorted, model.source.length);
  return { changes: sorted, selection, createdBodies, outerQuoteBody };
}
