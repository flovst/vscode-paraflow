import { invertedEffects } from "@codemirror/commands";
import { ensureSyntaxTree } from "@codemirror/language";
import {
  Annotation,
  MapMode,
  StateEffect,
  StateField,
  type ChangeDesc,
  type EditorState,
  type Extension,
  type Text,
} from "@codemirror/state";
import { createContainerSource } from "../../containerSource";
import { externalSyntaxRanges, type MarkdownTree } from "../../markdownContext";
import type { CreatedListBody } from "./editPlan";
import { clearCreatedListBodies, listExits, listExitHistory, restoreListExits } from "./exitSpacing";
import type { SourceRange } from "./model";
import { markdownColumns } from "./prefix";
import { indexExternalSyntax, isListNode, listSyntaxItems } from "./syntax";

export function listOwnerExists(
  state: EditorState,
  ownerFrom: number,
): boolean {
  const through = state.doc.lineAt(ownerFrom).to;
  const tree = ensureSyntaxTree(state, through, 50);
  if (!tree) return true;
  const containers = createContainerSource(state.doc, tree, through);
  return listSyntaxItems(
    state.doc,
    tree,
    indexExternalSyntax(externalSyntaxRanges(state, tree, through)),
    containers,
    through,
  ).some((fact) => fact.prefix.full.from === ownerFrom);
}

/** Uses the shared source path without constructing a ListModel in Source mode. */
export function createdListBodyValidator(
  source: Text,
  tree: MarkdownTree,
  excluded: readonly { from: number; to: number }[],
  through = source.length,
): (record: CreatedListBody) => boolean {
  const containers = createContainerSource(source, tree, through);
  const facts = listSyntaxItems(
    source,
    tree,
    indexExternalSyntax(excluded),
    containers,
    through,
  );
  return (record) => {
    const line = source.lineAt(record.bodyFrom);
    const owner = facts.find(
      (fact) => fact.prefix.full.from === record.ownerFrom,
    );
    if (!owner || line.from !== record.lineFrom || record.bodyFrom > line.to)
      return false;
    const firstBody =
      owner.node.getChild("Paragraph") ?? owner.node.getChild("Task");
    if (!firstBody) {
      for (let child = owner.node.firstChild; child; child = child.nextSibling)
        if (isListNode(child)) return false;
    }
    const origin = containers.listOrigin(owner.node, line);
    const ancestors = containers.ancestors(owner.node, line);
    if (
      record.bodyFrom < origin ||
      !/^[ \t]*$/.test(source.sliceString(origin, line.to)) ||
      ancestors.some((part) => part.kind === "quote" && !part.prefix) ||
      excluded.some((range) => range.from <= line.to && line.from <= range.to)
    )
      return false;
    // The written mark retains its parser owner when trailing spaces do not.
    const quote = ancestors.findLast((part) => part.kind === "quote")?.prefix;
    for (
      let node = tree.resolveInner(
        quote?.from ?? record.bodyFrom,
        quote ? 1 : -1,
      );
      node.parent;
      node = node.parent
    ) {
      if (node.name === "ListItem") {
        if (
          node.from !== owner.node.from &&
          !(
            owner.node.to <= record.bodyFrom &&
            ancestors.some(
              (part) => part.kind === "list" && part.syntax.from === node.from,
            )
          )
        ) {
          const parsed = facts.findIndex(
            (fact) => fact.node.from === node.from,
          );
          if (parsed < 0) return false;
          let parent = facts[parsed].parent;
          while (parent !== null && facts[parent] !== owner)
            parent = facts[parent].parent;
          if (parent === null) return false;
          const path = containers.ancestors(node, line);
          if (
            !ancestors.some((part) => part.kind === "quote") ||
            ancestors.some(
              (part, index) =>
                path[index]?.kind !== part.kind ||
                path[index].syntax.from !== part.syntax.from,
            ) ||
            path.slice(ancestors.length).some((part) => part.kind !== "list")
          )
            return false;
          const initial = source.line(owner.lineNumber);
          const indent =
            markdownColumns(
              source.sliceString(
                initial.from,
                containers.listOrigin(owner.node, initial),
              ),
            ) +
            owner.syntaxIndentColumns -
            containers.contentColumn(owner.node, owner.lineNumber);
          const body = containers.bodyLine(owner.node, line.number, indent);
          // A separated blank quote line may extend a descendant past a parent's body.
          if (
            body.from !== record.bodyFrom ||
            markdownColumns(source.sliceString(line.from, body.from)) !==
              containers.contentColumn(owner.node, line.number) + indent
          )
            return false;
          const separator = source.line(line.number - 1);
          if (
            containers
              .ancestors(owner.node, separator)
              .some((part) => part.kind === "quote" && !part.prefix) ||
            !/^[ \t]*$/.test(
              source.sliceString(
                containers.listOrigin(owner.node, separator),
                separator.to,
              ),
            )
          )
            return false;
        }
        break;
      }
      if (node.name === "Blockquote") {
        if (
          !ancestors.some(
            (part) => part.kind === "quote" && part.syntax.from === node.from,
          )
        )
          return false;
      } else if (
        node.name !== "QuoteMark" &&
        node.name !== "Paragraph" &&
        node.name !== "Task" &&
        !isListNode(node)
      )
        return false;
    }
    for (
      let number = source.lineAt(owner.node.to).number;
      number < line.number;
      number += 1
    ) {
      const gap = source.line(number);
      const from = Math.max(
        owner.node.to,
        containers.listOrigin(owner.node, gap),
      );
      if (!/^[ \t]*$/.test(source.sliceString(from, gap.to))) return false;
    }
    return true;
  };
}

function mapBodies(
  bodies: readonly CreatedListBody[],
  changes: ChangeDesc,
): CreatedListBody[] {
  return bodies.flatMap((body) => {
    const lineFrom = changes.mapPos(body.lineFrom, 1, MapMode.TrackDel);
    const bodyFrom = changes.mapPos(body.bodyFrom, -1, MapMode.TrackDel);
    const ownerFrom = changes.mapPos(body.ownerFrom, 1);
    return lineFrom === null || bodyFrom === null || ownerFrom === null
      ? []
      : [{ ...body, lineFrom, bodyFrom, ownerFrom }];
  });
}

export const registerCreatedListBodies = StateEffect.define<
  readonly CreatedListBody[]
>({ map: mapBodies });

// The index addresses the immutable start-state array, not a source coordinate.
export const consumeCreatedListBody = StateEffect.define<number>();

export { clearCreatedListBodies };

interface BodyEntry {
  readonly body: CreatedListBody;
  readonly tokens: readonly SourceRange[] | null;
}

interface BodyState {
  readonly bodies: readonly CreatedListBody[];
  readonly entries: readonly BodyEntry[];
}

function bodyState(entries: readonly BodyEntry[]): BodyState {
  return { bodies: entries.map((entry) => entry.body), entries };
}

function mapEntry(entry: BodyEntry, changes: ChangeDesc): BodyEntry | null {
  let tokens: SourceRange[] | null = null;
  if (entry.tokens) {
    tokens = [];
    for (const token of entry.tokens) {
      let changed = false;
      changes.iterChangedRanges((from, to) => {
        if (
          (from < token.to && token.from < to) ||
          (from === to && token.from < from && from < token.to)
        )
          changed = true;
      });
      if (changed) return null;
      tokens.push({
        from: changes.mapPos(token.from, 1),
        to: changes.mapPos(token.to, -1),
      });
    }
  }
  const body = mapBodies([entry.body], changes)[0];
  return body ? { body, tokens } : null;
}

const restoreCreatedListBodies = StateEffect.define<BodyState>({
  map(value, changes) {
    return bodyState(
      value.entries.flatMap((entry) => {
        if (
          entry.body.lineFrom > 0 &&
          changes.mapPos(entry.body.lineFrom - 1, 1, MapMode.TrackAfter) ===
            null
        )
          return [];
        const mapped = mapEntry(entry, changes);
        return mapped ? [mapped] : [];
      }),
    );
  },
});

const createdListBodies = StateField.define<BodyState>({
  create: () => bodyState([]),
  update(value, transaction) {
    const restored = transaction.effects
      .filter((effect) => effect.is(restoreCreatedListBodies))
      .at(-1);
    if (restored)
      return bodyState(
        restored.value.entries.map((entry) => ({
          ...entry,
          body: {
            ...entry.body,
            lineFrom: transaction.newDoc.lineAt(entry.body.bodyFrom).from,
          },
        })),
      );
    if (transaction.effects.some((effect) => effect.is(clearCreatedListBodies)))
      return bodyState([]);
    const consumed = transaction.effects
      .filter((effect) => effect.is(consumeCreatedListBody))
      .map((effect) => effect.value);
    const upserts = transaction.effects
      .filter((effect) => effect.is(registerCreatedListBodies))
      .flatMap((effect) => effect.value);
    if (!transaction.docChanged && !consumed.length && !upserts.length)
      return value;

    const mapped = value.entries.flatMap((entry, index): BodyEntry[] => {
      if (consumed.includes(index)) return [];
      const result = mapEntry(entry, transaction.changes);
      if (!result) return [];
      const body = result.body;
      const line = transaction.newDoc.lineAt(body.bodyFrom);
      const left = transaction.changes.mapPos(
        entry.body.lineFrom,
        -1,
        MapMode.TrackDel,
      );
      const separatorSurvives =
        entry.body.lineFrom === 0 ||
        transaction.changes.mapPos(
          entry.body.lineFrom - 1,
          1,
          MapMode.TrackAfter,
        ) !== null;
      const sameLine =
        transaction.newDoc.lineAt(body.lineFrom).from === line.from;
      const lineFrom =
        left === line.from || (separatorSurvives && sameLine)
          ? line.from
          : body.lineFrom;
      return [{ ...result, body: { ...body, lineFrom } }];
    });
    const nextByLine = new Map(
      mapped.map((entry) => [entry.body.lineFrom, entry]),
    );
    for (const body of upserts) {
      // Deleting the last typed character recreates this row as an empty body.
      const exited = transaction.state.field(listExits).some((exit) => exit.lineFrom === body.lineFrom);
      nextByLine.set(body.lineFrom, {
        body: exited ? { ...body, markerExit: true } : body,
        tokens: null,
      });
    }
    let next = [...nextByLine.values()].filter(({ body }) => {
      const line = transaction.newDoc.lineAt(body.bodyFrom);
      return (
        line.from === body.lineFrom &&
        body.bodyFrom <= line.to &&
        /^[ \t]*$/.test(transaction.newDoc.sliceString(body.bodyFrom, line.to))
      );
    });
    if ((transaction.docChanged || upserts.length) && next.length) {
      const through = Math.max(
        ...next.flatMap(({ body }) => [
          transaction.newDoc.lineAt(body.ownerFrom).to,
          transaction.newDoc.lineAt(body.bodyFrom).to,
        ]),
      );
      const tree = ensureSyntaxTree(transaction.state, through, 50);
      // Commands revalidate ownership if the marker-line tree is still pending.
      if (!tree) return bodyState(next);
      const excluded = externalSyntaxRanges(transaction.state, tree, through);
      const containers = createContainerSource(
        transaction.newDoc,
        tree,
        through,
      );
      const facts = listSyntaxItems(
        transaction.newDoc,
        tree,
        indexExternalSyntax(excluded),
        containers,
        through,
      );
      const valid = createdListBodyValidator(
        transaction.newDoc,
        tree,
        excluded,
        through,
      );
      next = next.flatMap((entry): BodyEntry[] => {
        const owner = facts.find((fact) =>
          entry.tokens
            ? fact.node.getChild("ListMark")!.from === entry.tokens[0].from
            : fact.prefix.full.from === entry.body.ownerFrom,
        );
        if (!owner) return transaction.docChanged ? [] : [entry];
        const body = entry.tokens
          ? { ...entry.body, ownerFrom: owner.prefix.full.from }
          : entry.body;
        if (transaction.docChanged && !valid(body)) return [];
        const ancestors = [
          ...containers.ancestors(
            owner.node,
            transaction.newDoc.line(owner.lineNumber),
          ),
          ...containers.ancestors(
            owner.node,
            transaction.newDoc.lineAt(body.bodyFrom),
          ),
        ];
        const mark = owner.node.getChild("ListMark")!;
        const tokens: SourceRange[] = [{ from: mark.from, to: mark.to }];
        for (const part of ancestors) {
          if (part.kind === "quote") {
            tokens.push({ from: part.syntax.from, to: part.syntax.from + 1 });
            if (part.prefix)
              tokens.push({ from: part.prefix.from, to: part.prefix.from + 1 });
          } else {
            const marker = facts
              .find((fact) => fact.node.from === part.syntax.from)!
              .node.getChild("ListMark")!;
            tokens.push({ from: marker.from, to: marker.to });
          }
        }
        return [{ body, tokens }];
      });
    }
    return bodyState(next);
  },
});

const sharedState: Extension = [
  listExits,
  listExitHistory,
  createdListBodies,
  invertedEffects.of((transaction) => {
    if (!transaction.docChanged) return [];
    const before = transaction.startState.field(createdListBodies);
    const after = transaction.state.field(createdListBodies);
    return before.bodies.length || after.bodies.length
      ? [restoreCreatedListBodies.of(before)]
      : [];
  }),
];

export function createStructuredListStateExtension(): Extension {
  return sharedState;
}

// Native history replays Markdown without CM selection and spacing effects.
export const listHistoryStep = Annotation.define<boolean>();
export function listHistoryEffects(state: EditorState) {
  return [
    restoreListExits.of(state.field(listExits)),
    restoreCreatedListBodies.of(state.field(createdListBodies)),
  ];
}

export function listCreatedBodies(
  state: EditorState,
): readonly CreatedListBody[] {
  return state.field(createdListBodies).bodies;
}
