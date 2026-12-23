import { documentTail } from "./documentTail";
import { invertedEffects, isolateHistory } from "@codemirror/commands";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import {
  EditorSelection,
  EditorState,
  MapMode,
  Prec,
  StateEffect,
  StateField,
  Text,
  Transaction,
  type Extension,
  type TransactionSpec,
} from "@codemirror/state";
import { keymap, type EditorView } from "@codemirror/view";

import { htmlSourceModel } from "../../htmlSourceContext";
import { isMermaidLanguage } from "../../mermaidPreview";
import { documentText } from "../../../markdown/documentText";
import { plainBlockChange } from "../../plainBlockChange";
import {
  partitionParagraphRun,
  type ParagraphRun,
} from "../../../markdown/paragraphRuns";
export { createParagraphPresentationExtension } from "./presentation";
export { runParagraphNavigation, runParagraphDelete } from "./navigation";
import {
  paragraphSelectionFilter,
  paragraphPresentationEnabled,
} from "./presentation";
import { calloutQuoteHeader } from "../callout/sourceModel";
import { findHtmlTableOwners } from "../table/htmlOwner";
import { hidesWholeFrontmatter } from "../metadataPresentation";
import {
  bodyTabInsertion,
  removeLastLeadingBodyTab,
  splitLeadingBodyTabs,
} from "./tab";

import {
  documentFrontmatter,
  externalSyntaxOwnsCaret,
  externalSyntaxRanges,
  type MarkdownTree,
  type MarkdownNode,
} from "../../markdownContext";

export type ParagraphEnterOperation = "enter" | "shift-enter";

export const registerEmptyBody = StateEffect.define<number>();
export const restoreEmptyBodies = StateEffect.define<readonly number[]>({
  map: (anchors, changes) =>
    anchors.flatMap((anchor) => {
      // Inverted empty-row metadata can describe the pre-deletion document.
      // A host/history rebase maps the shorter current document instead.
      // Drop the deleted presentation anchor; never clamp it onto unrelated text.
      if (anchor > changes.length) return [];
      const mapped = changes.mapPos(anchor, 1, MapMode.TrackDel);
      return mapped === null ? [] : [mapped];
    }),
});

// A soft break can create an editable row outside the static newline partition.
// Keep only its source anchor, and restore it with the source history event.
const emptyBodies = StateField.define<readonly number[]>({
  create: () => [],
  update(anchors, transaction) {
    if (
      !transaction.docChanged &&
      !transaction.effects.some(
        (effect) =>
          effect.is(restoreEmptyBodies) || effect.is(registerEmptyBody),
      )
    )
      return anchors;
    let next = anchors.flatMap((anchor) => {
      if (
        transaction.docChanged &&
        !transaction.isUserEvent("input") &&
        !transaction.isUserEvent("delete") &&
        !transaction.isUserEvent("undo") &&
        !transaction.isUserEvent("redo")
      ) {
        const line = transaction.startState.doc.lineAt(anchor);
        let replaced = false;
        transaction.changes.iterChangedRanges((from, to) => {
          if (from <= line.from && to >= line.to) replaced = true;
        });
        if (replaced) return [];
      }
      const mapped = transaction.changes.mapPos(anchor, 1, MapMode.TrackDel);
      return mapped === null ? [] : [mapped];
    });
    for (const effect of transaction.effects) {
      if (effect.is(restoreEmptyBodies)) next = [...effect.value];
      if (effect.is(registerEmptyBody)) next.push(effect.value);
    }
    if (
      transaction.docChanged &&
      transaction.state.facet(paragraphPresentationEnabled) &&
      (transaction.isUserEvent("input") || transaction.isUserEvent("delete")) &&
      transaction.newSelection.ranges.length === 1 &&
      transaction.newSelection.main.empty
    ) {
      const position = transaction.newSelection.main.head;
      if (!transaction.newDoc.lineAt(position).text.length) {
        const tree = ensureSyntaxTree(
          transaction.state,
          transaction.newDoc.length,
          50,
        );
        if (
          tree &&
          documentGapAt(tree, position) &&
          paragraphRunAtDocumentGap(transaction.state, tree, position, {
            explicitAnchors: [],
          })
        )
          next.push(position);
      }
    }
    return [...new Set(next)].filter((anchor) =>
      /^[ \t]*$/.test(transaction.newDoc.lineAt(anchor).text),
    );
  },
});

export function paragraphCreatedBodies(state: EditorState): readonly number[] {
  return state.field(emptyBodies);
}

export function restoreParagraphSelection(
  state: EditorState,
  selection: { readonly anchor: number; readonly head: number },
): readonly StateEffect<number>[] {
  const { anchor, head } = selection;
  if (anchor !== head || state.doc.lineAt(head).text.length) return [];
  const tree = ensureSyntaxTree(state, state.doc.length, 50);
  if (
    !tree ||
    !documentGapAt(tree, head) ||
    !paragraphRunAtDocumentGap(state, tree, head, {
      explicitAnchors: [head],
      restoringSelection: true,
    })
  )
    return [];
  // Rebuild the saved empty row before Live normalizes the restored caret.
  return [registerEmptyBody.of(head)];
}

export function firstEndingAtOrAfter(
  ranges: readonly { to: number }[],
  position: number,
): number {
  let low = 0,
    high = ranges.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (ranges[middle].to < position) low = middle + 1;
    else high = middle;
  }
  return low;
}

function externalOwnsPosition(
  ranges: readonly { from: number; to: number }[],
  position: number,
): boolean {
  const index = firstEndingAtOrAfter(ranges, position);
  return index < ranges.length && ranges[index].from <= position;
}

export function rawHtmlOwnedPositions(
  state: EditorState,
  tree: MarkdownTree,
  positions: readonly number[],
  external?: readonly { from: number; to: number }[],
  scope: MarkdownNode = tree.topNode,
): ReadonlySet<number> {
  const sorted = [...new Set(positions)].sort((left, right) => left - right);
  const owned = new Set<number>();
  if (!sorted.length) return owned;
  const lastPosition = sorted.at(-1)!;
  const excluded = external ?? externalSyntaxRanges(state, tree, lastPosition);
  const open: string[] = [];
  const voidTags = new Set([
    "area",
    "base",
    "br",
    "col",
    "embed",
    "hr",
    "img",
    "input",
    "link",
    "meta",
    "param",
    "source",
    "track",
    "wbr",
  ]);
  let next = 0;
  const recordThrough = (position: number): void => {
    while (next < sorted.length && sorted[next] <= position) {
      if (open.length) owned.add(sorted[next]);
      next += 1;
    }
  };
  const visit = (node: MarkdownNode): void => {
    if (node.from >= lastPosition) return;
    if (node.name === "OpenTag" || node.name === "CloseTag") {
      recordThrough(node.from);
      if (externalOwnsPosition(excluded, node.from)) return;
      const tag = node.getChild("TagName");
      if (!tag) return;
      const name = state.sliceDoc(tag.from, tag.to).toLowerCase();
      if (node.name === "CloseTag") {
        const opening = open.lastIndexOf(name);
        if (opening !== -1) open.splice(opening);
      } else if (
        !voidTags.has(name) &&
        !/\/\s*>$/.test(state.sliceDoc(node.from, node.to))
      )
        open.push(name);
      return;
    }
    for (let child = node.firstChild; child; child = child.nextSibling)
      visit(child);
  };
  const mountedTokens = (node: MarkdownNode): void => {
    let mounted = tree.resolveInner(node.from, 1);
    while (mounted.parent && mounted.parent.name !== node.name)
      mounted = mounted.parent;
    visit(mounted);
  };
  const continuingTokens = (node: MarkdownNode): void => {
    if (node.from >= lastPosition) return;
    if (node.name === "HTMLTag") {
      mountedTokens(node);
      return;
    }
    for (let child = node.firstChild; child; child = child.nextSibling)
      continuingTokens(child);
  };
  // Markdown splits raw HTML at blank rows. Keep the mounted HTML tag
  // ownership across those fragments and intervening Markdown paragraphs.
  for (
    let block = scope.firstChild;
    block && block.from < lastPosition;
    block = block.nextSibling
  ) {
    if (block.name === "HTMLBlock") mountedTokens(block);
    else if (
      block.name === "Paragraph" ||
      block.name === "Task" ||
      /^(?:ATX|Setext)Heading[1-6]$/.test(block.name)
    )
      continuingTokens(block);
  }
  recordThrough(lastPosition);
  return owned;
}

export function rawHtmlOwnsCaret(
  state: EditorState,
  tree: MarkdownTree,
  position: number,
): boolean {
  return rawHtmlOwnedPositions(state, tree, [position]).has(position);
}

function documentGapAt(tree: MarkdownTree, position: number): boolean {
  return (
    topLevelListGap(tree, position) !== null ||
    (
    !tree.resolveInner(position, -1).parent &&
    !tree.resolveInner(position, 1).parent
    )
  );
}

// Lezer keeps same-marker siblings in one list across an exited body paragraph.
// The list model splits at these bare blank runs; paragraph presentation must
// claim the unowned run even though its syntax parent is still BulletList.
function topLevelListGap(tree: MarkdownTree, position: number): { from: number; to: number } | null {
  const node = tree.resolveInner(position, 1);
  if (!/^(Bullet|Ordered)List$/.test(node.name) || node.parent?.name !== 'Document') return null;
  for (let before = node.firstChild; before?.nextSibling; before = before.nextSibling) {
    const after = before.nextSibling;
    if (before.name === 'ListItem' && after.name === 'ListItem' &&
        before.to < position && position < after.from && after.from - before.to >= 3)
      return { from: before.to, to: after.from };
  }
  return null;
}

const headingBlock = /^(?:ATXHeading[1-6]|SetextHeading[12])$/;
const listBlock = /^(?:Bullet|Ordered)List$/;
const htmlTableBoundsByDocument = new WeakMap<
  Text,
  WeakMap<MarkdownTree, ReadonlyMap<number, number>>
>();

function htmlTableBounds(
  source: Text,
  tree: MarkdownTree,
): ReadonlyMap<number, number> {
  let trees = htmlTableBoundsByDocument.get(source);
  if (!trees) htmlTableBoundsByDocument.set(source, (trees = new WeakMap()));
  let bounds = trees.get(tree);
  if (!bounds) {
    bounds = new Map(
      findHtmlTableOwners(source, tree).map(({ syntax }) => [
        syntax.from,
        syntax.to,
      ]),
    );
    trees.set(tree, bounds);
  }
  return bounds;
}

function tableBoundary(
  state: EditorState,
  tree: MarkdownTree,
  node: MarkdownNode,
  side: -1 | 1,
): boolean {
  if (node.name === "Table") return true;
  if (node.name !== "HTMLBlock") return false;
  const end = htmlTableBounds(state.doc, tree).get(node.from);
  return end !== undefined && (side > 0 || end === node.to);
}

function ordinaryParagraph(state: EditorState, node: MarkdownNode): boolean {
  return (
    node.name === "Paragraph" &&
    !imageOnlyParagraph(state, node) &&
    !/^\s*!\[\[[\s\S]*?\]\]\s*$/.test(state.sliceDoc(node.from, node.to))
  );
}

export function bodyParagraphs(state: EditorState): MarkdownNode[] {
  const tree = syntaxTree(state);
  const external = externalSyntaxRanges(state, tree);
  const paragraphs = [];
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    if (
      !externalOwnsPosition(external, node.from) &&
      ordinaryParagraph(state, node)
    )
      paragraphs.push(node);
  }
  const raw = rawHtmlOwnedPositions(
    state,
    tree,
    paragraphs.map(({ from }) => from),
    external,
  );
  return paragraphs.filter(({ from }) => !raw.has(from));
}

function textBoundary(state: EditorState, node: MarkdownNode): boolean {
  return headingBlock.test(node.name) || ordinaryParagraph(state, node);
}

function diagramOrFormulaBoundary(
  state: EditorState,
  node: MarkdownNode,
): boolean {
  if (node.name === "MathBlock") return true;
  if (node.name !== "FencedCode") return false;
  const info = node.getChild("CodeInfo");
  return Boolean(
    info &&
    isMermaidLanguage(state.sliceDoc(info.from, info.to).match(/\S+/)?.[0]),
  );
}

function projectedBlockBoundary(
  state: EditorState,
  tree: MarkdownTree,
  node: MarkdownNode,
  side: -1 | 1,
): boolean {
  switch (node.name) {
    case "FencedCode":
    case "CodeBlock":
      return true;
    case "Blockquote": {
      const callout = calloutQuoteHeader(state.doc, node);
      if (callout) return callout.header !== null;
      for (let child = node.firstChild; child; child = child.nextSibling)
        if (child.name !== "QuoteMark") return false;
      return true;
    }
    case "HTMLBlock":
      return htmlSourceModel(state.doc, tree).blocks.some((block) =>
        side < 0
          ? state.doc.lineAt(block.to).to === node.to
          : block.from === node.from,
      );
    default:
      return false;
  }
}

function structuralSeparator(
  state: EditorState,
  tree: MarkdownTree,
  before: MarkdownNode,
  after: MarkdownNode,
  singleBlank: boolean,
): boolean {
  if (
    imageOnlyParagraph(state, before) ||
    imageOnlyParagraph(state, after) ||
    before.name === "FootnoteDefinition" ||
    after.name === "FootnoteDefinition" ||
    before.name === "HorizontalRule" ||
    after.name === "HorizontalRule" ||
    diagramOrFormulaBoundary(state, before) ||
    diagramOrFormulaBoundary(state, after)
  )
    return true;
  if (headingBlock.test(before.name) &&
      (ordinaryParagraph(state, after) || after.name === "Blockquote"))
    return true;
  if ((listBlock.test(before.name) || before.name === "Blockquote") && ordinaryParagraph(state, after)) return true;
  if (
    (listBlock.test(before.name) && listBlock.test(after.name)) ||
    (listBlock.test(before.name) && after.name === "Blockquote") ||
    (before.name === "Blockquote" && listBlock.test(after.name))
  )
    return true;
  const beforeText = textBoundary(state, before);
  const afterText = textBoundary(state, after);
  const beforeTable = tableBoundary(state, tree, before, -1);
  const afterTable = tableBoundary(state, tree, after, 1);
  const beforeBlock = projectedBlockBoundary(state, tree, before, -1);
  const afterBlock = projectedBlockBoundary(state, tree, after, 1);
  if (
    (beforeText && (afterTable || afterBlock)) ||
    (afterText && (beforeTable || beforeBlock)) ||
    (beforeBlock && (afterTable || afterBlock)) ||
    (beforeTable && afterTable) ||
    (beforeTable && afterBlock)
  )
    return true;
  if (before.name === "Blockquote" && after.name === "Blockquote") {
    const beforeCallout = calloutQuoteHeader(state.doc, before);
    const afterCallout = calloutQuoteHeader(state.doc, after);
    if (
      (beforeCallout?.header && !afterCallout) ||
      (afterCallout?.header && !beforeCallout)
    )
      return true;
  }
  return (
    (headingBlock.test(before.name) && listBlock.test(after.name)) ||
    (listBlock.test(before.name) && headingBlock.test(after.name)) ||
    (singleBlank &&
      ordinaryParagraph(state, before) &&
      listBlock.test(after.name) &&
      Boolean(after.firstChild?.firstChild?.nextSibling))
  );
}

export function structuralBoundaryGaps(state: EditorState): number[] {
  const tree = syntaxTree(state);
  const external = externalSyntaxRanges(state, tree);
  const positions: number[] = [];
  const metadata = documentFrontmatter(state.doc);
  if (
    metadata?.closed &&
    !hidesWholeFrontmatter(state) &&
    metadata.to < state.doc.length &&
    state.doc.lineAt(metadata.to + 1).length > 0
  )
    positions.push(metadata.to + 1);
  for (
    let before = tree.topNode.firstChild;
    before?.nextSibling;
    before = before.nextSibling
  ) {
    const after = before.nextSibling;
    if (
      after.from !== before.to + 1 ||
      state.sliceDoc(before.to, after.from) !== "\n"
    )
      continue;
    if (
      (externalOwnsPosition(external, before.to) &&
        before.name !== "MathBlock" &&
        before.name !== "FootnoteDefinition") ||
      (externalOwnsPosition(external, after.from) &&
        after.name !== "MathBlock" &&
        after.name !== "FootnoteDefinition")
    )
      continue;
    if (structuralSeparator(state, tree, before, after, false))
      positions.push(after.from);
  }
  const htmlOwned = rawHtmlOwnedPositions(state, tree, positions, external);
  return [...new Set(positions)].filter((position) => !htmlOwned.has(position));
}

function paragraphRunAtDocumentGap(
  state: EditorState,
  tree: MarkdownTree,
  position: number,
  options: {
    readonly external?: readonly { from: number; to: number }[];
    readonly htmlOwned?: ReadonlySet<number>;
    readonly explicitAnchors?: readonly number[];
    readonly restoringSelection?: boolean;
    readonly frontmatterEnd?: number;
    readonly adjacent?: {
      readonly before: MarkdownNode | null;
      readonly after: MarkdownNode | null;
    };
  } = {},
): ParagraphRun | null {
  const { external, htmlOwned, explicitAnchors } = options;
  const externalOwns = (at: number): boolean =>
    external
      ? externalOwnsPosition(external, at)
      : externalSyntaxOwnsCaret(state, tree, at);
  const line = state.doc.lineAt(position);
  if (line.text.length) return null;
  const tail = documentTail(state);
  if (tail && tail.count && position > tail.end) {
    if (tail.count === 1) return null;
    return partitionParagraphRun({ kind: "trailing", from: tail.end, to: tail.length,
      explicitAnchors: explicitAnchors ?? state.field(emptyBodies, false) ?? [] });
  }

  if (
    htmlOwned
      ? htmlOwned.has(position)
      : rawHtmlOwnsCaret(state, tree, position)
  )
    return null;
  let from = position,
    to = position;
  while (from > 0 && state.doc.sliceString(from - 1, from) === "\n") from -= 1;
  while (to < state.doc.length && state.doc.sliceString(to, to + 1) === "\n")
    to += 1;
  const anchors = explicitAnchors ?? state.field(emptyBodies, false) ?? [];
  const listGap = topLevelListGap(tree, position);
  if (listGap && listGap.from === from && listGap.to === to)
    return partitionParagraphRun({ kind: 'middle', from, to, explicitAnchors: anchors });
  const explicitQuoteExit = anchors.some(
    (anchor) => from <= anchor && anchor <= to,
  );
  const blockAt = (at: number, side: -1 | 1): MarkdownNode | null => {
    let node = options.adjacent
      ? side < 0
        ? options.adjacent.before
        : options.adjacent.after
      : tree.resolveInner(at, side);
    if (!node) return null;
    while (node.parent?.parent) node = node.parent;
    return node.parent?.name === "Document" &&
      (side < 0 ? node.to === at : node.from === at)
      ? node
      : null;
  };
  const boundary = (at: number, side: -1 | 1): boolean => {
    const adjacent = state.doc.lineAt(side < 0 ? at - 1 : at + 1);
    if (/^[ \t]+$/.test(adjacent.text)) {
      return (
        tree.resolveInner(adjacent.to, side).name === "Document" &&
        !externalOwns(adjacent.to)
      );
    }
    const node = blockAt(at, side);
    if (!node || externalOwns(at)) return false;
    // Only an explicit exit transfers a quote's surrounding gap to paragraph editing.
    if (explicitQuoteExit && node.name === "Blockquote") {
      let owner: MarkdownNode | null = node;
      while (owner?.name === "Blockquote") {
        const callout = calloutQuoteHeader(state.doc, owner);
        if (callout && !callout.header) return false;
        let child: MarkdownNode | null =
          side < 0 ? owner.lastChild : owner.firstChild;
        while (child?.name === "QuoteMark")
          child = side < 0 ? child.prevSibling : child.nextSibling;
        owner = child;
      }
      return owner?.name === "Paragraph";
    }
    if (headingBlock.test(node.name)) return true;
    if (
      side > 0 &&
      from > 0 &&
      tableBoundary(state, tree, node, side) &&
      headingBlock.test(blockAt(from, -1)?.name ?? "")
    )
      return true;
    return ordinaryParagraph(state, node);
  };
  const structuralGap = (): boolean => {
    if (from === 0 || to === state.doc.length) return false;
    if (from === options.frontmatterEnd) return to - from === 2;
    const before = blockAt(from, -1);
    const after = blockAt(to, 1);
    if (
      !before ||
      !after ||
      (externalOwns(from) &&
        before.name !== "MathBlock" &&
        before.name !== "FootnoteDefinition") ||
      (externalOwns(to) &&
        after.name !== "MathBlock" &&
        after.name !== "FootnoteDefinition")
    )
      return false;
    // An empty list exit can leave a longer gap between a fence and the
    // next block. Keep its editable row separate from the code body.
    if (
      before.name === "FencedCode" &&
      (listBlock.test(after.name) || after.name === "Blockquote" ||
        structuralSeparator(state, tree, before, after, true))
    )
      return true;
    // Exiting a list between two list blocks serializes one body paragraph as
    // four newlines. Apply the same rhythm to the entire run, not only a
    // single separator, so its two layout edges cannot accept a caret.
    if (
      listBlock.test(after.name) &&
      (listBlock.test(before.name) || textBoundary(state, before) || before.name === "Blockquote")
    )
      return true;
    if ((listBlock.test(before.name) || before.name === "Blockquote") && ordinaryParagraph(state, after)) return true;
    if (to - from === 2)
      return structuralSeparator(state, tree, before, after, true);
    return (
      headingBlock.test(after.name) &&
      (listBlock.test(before.name) ||
        before.name === "MathBlock" ||
        (before.name === "Blockquote" &&
          /^SetextHeading[12]$/.test(before.lastChild?.name ?? "")))
    );
  };
  if (
    (externalOwns(position) ||
      (from > 0 && !boundary(from, -1)) ||
      (to < state.doc.length && !boundary(to, 1))) &&
    (options.restoringSelection || !structuralGap())
  )
    return null;
  return partitionParagraphRun({
    kind:
      from === 0
        ? to === state.doc.length
          ? "document"
          : "leading"
        : to === state.doc.length
          ? "trailing"
          : "middle",
    from,
    to,
    explicitAnchors: anchors,
  });
}

function calculateParagraphRuns(state: EditorState): readonly ParagraphRun[] {
  const tree = ensureSyntaxTree(state, state.doc.length, 50);
  if (!tree) return [];
  if (!state.doc.length)
    return [
      partitionParagraphRun({
        kind: "document",
        from: 0,
        to: 0,
        explicitAnchors: [],
      })!,
    ];
  const runs: ParagraphRun[] = [];
  const positions = [...documentText(state.doc).matchAll(/\n+/g)]
    .filter(
      (match) =>
        match.index === 0 ||
        match[0].length > 1 ||
        match.index + 1 === state.doc.length,
    )
    .map((match) => (match.index === 0 ? 0 : match.index + 1));
  const external = externalSyntaxRanges(state, tree);
  const metadata = documentFrontmatter(state.doc);
  const htmlOwned = rawHtmlOwnedPositions(state, tree, positions, external);
  let block = tree.topNode.firstChild;
  let before: MarkdownNode | null = null;
  for (const position of positions) {
    while (block && block.to < position) {
      before = block;
      block = block.nextSibling;
    }
    if (block && block.from <= position && !topLevelListGap(tree, position)) continue;
    const run = paragraphRunAtDocumentGap(state, tree, position, {
      external,
      htmlOwned,
      frontmatterEnd: metadata?.closed ? metadata.to : undefined,
      adjacent: { before, after: block },
    });
    if (run) runs.push(run);
  }
  return runs;
}

function shiftRuns(runs: readonly ParagraphRun[], from: number, delta: number) {
  if (!delta || !runs.length || runs[runs.length - 1].to < from) return runs;
  const result = runs.slice();
  for (let i = firstEndingAtOrAfter(runs, from); i < runs.length; i++) {
    const run = runs[i];
    result[i] = {
      kind: run.kind, from: run.from + delta, to: run.to + delta,
      editableAnchors: run.editableAnchors.map(at => at + delta),
      gaps: run.gaps.map(gap => ({ from: gap.from + delta, to: gap.to + delta })),
      rows: run.rows.map(row => ({ position: row.position + delta, kind: row.kind })),
    };
  }
  return result;
}

export function paragraphMapping(tr: Transaction) {
  if (tr.startState.field(emptyBodies).length || tr.state.field(emptyBodies).length)
    return null;
  return plainBlockChange(tr);
}

export const paragraphRunState = StateField.define<readonly ParagraphRun[]>({
  create: calculateParagraphRuns,
  update(runs, transaction) {
    const change = transaction.docChanged && paragraphMapping(transaction);
    if (change) return shiftRuns(runs, change.from, change.delta);
    return transaction.docChanged ||
      transaction.startState.field(emptyBodies) !== transaction.state.field(emptyBodies) ||
      syntaxTree(transaction.startState) !== syntaxTree(transaction.state)
      ? calculateParagraphRuns(transaction.state)
      : runs;
  },
});

export function paragraphRuns(state: EditorState): readonly ParagraphRun[] {
  return state.field(paragraphRunState, false) ?? calculateParagraphRuns(state);
}

function emptyParagraphAt(
  state: EditorState,
  tree: MarkdownTree,
  position: number,
): boolean {
  const line = state.doc.lineAt(position);
  if (/^[ \t]+$/.test(line.text)) {
    return (
      !externalSyntaxOwnsCaret(state, tree, position) &&
      documentGapAt(tree, position) &&
      !rawHtmlOwnsCaret(state, tree, position)
    );
  }
  if (line.text.length || !documentGapAt(tree, position)) return false;
  return (
    paragraphRunAtDocumentGap(state, tree, position)?.editableAnchors.includes(
      position,
    ) ?? false
  );
}

function escaped(source: string, position: number): boolean {
  let slashes = 0;
  while (position > 0 && source[--position] === "\\") slashes += 1;
  return slashes % 2 === 1;
}

function inlineMathOwnsCaret(
  source: string,
  from: number,
  tree: MarkdownTree,
  position: number,
  scope: MarkdownNode,
): boolean {
  for (let cursor = 0; cursor < source.length; cursor += 1) {
    if (source[cursor] !== "$" || escaped(source, cursor)) continue;
    const owner = tree.resolveInner(from + cursor, 1);
    if (
      owner.name !== scope.name ||
      owner.from !== scope.from ||
      owner.to !== scope.to
    )
      continue;
    let width = 1;
    while (source[cursor + width] === "$") width += 1;
    let closing = cursor + width;
    while (closing < source.length) {
      if (source[closing] !== "$" || escaped(source, closing)) {
        closing += 1;
        continue;
      }
      let closingWidth = 1;
      while (source[closing + closingWidth] === "$") closingWidth += 1;
      if (closingWidth === width) break;
      closing += closingWidth;
    }
    const end = Math.min(closing + width, source.length);
    if (from + cursor <= position && position <= from + end) return true;
    cursor = end - 1;
  }
  return false;
}

function imageOnlyParagraph(
  state: EditorState,
  paragraph: MarkdownNode,
): boolean {
  let image = false;
  const wrappers = new Set([
    "Paragraph",
    "Task",
    "Emphasis",
    "StrongEmphasis",
    "Strikethrough",
    "Link",
  ]);
  const marks = new Set([
    "TaskMarker",
    "EmphasisMark",
    "StrikethroughMark",
    "LinkMark",
    "URL",
    "Title",
  ]);
  const visit = (node: MarkdownNode): boolean => {
    if (
      node.name === "Image" ||
      (node.name === "HTMLTag" &&
        /^<img\b/i.test(state.sliceDoc(node.from, node.to)))
    ) {
      image = true;
      return true;
    }
    if (marks.has(node.name)) return true;
    if (!wrappers.has(node.name)) return false;
    let cursor = node.from;
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (state.sliceDoc(cursor, child.from).trim() || !visit(child))
        return false;
      cursor = child.to;
    }
    return !state.sliceDoc(cursor, node.to).trim();
  };
  return visit(paragraph) && image;
}

function inlineHtmlOwnsCaret(
  state: EditorState,
  paragraph: MarkdownNode,
  position: number,
): boolean {
  const stack: { name: string; from: number }[] = [];
  const voidTags = new Set([
    "area",
    "base",
    "br",
    "col",
    "embed",
    "hr",
    "img",
    "input",
    "link",
    "meta",
    "param",
    "source",
    "track",
    "wbr",
  ]);
  let owned = false;
  const visit = (node: MarkdownNode): void => {
    if (node.name === "HTMLTag") {
      const source = state.sliceDoc(node.from, node.to);
      const tag = /^<\s*(\/?)\s*([a-z][\w-]*)\b/i.exec(source);
      if (!tag) return;
      const name = tag[2].toLowerCase();
      if (tag[1]) {
        const opening = stack.findLastIndex((entry) => entry.name === name);
        if (opening !== -1) {
          if (stack[opening].from <= position && position <= node.to)
            owned = true;
          stack.splice(opening);
        }
      } else if (!voidTags.has(name) && !/\/\s*>$/.test(source))
        stack.push({ name, from: node.from });
      return;
    }
    for (let child = node.firstChild; child; child = child.nextSibling)
      visit(child);
  };
  visit(paragraph);
  return owned || stack.some((entry) => entry.from <= position);
}

/** Shared inline admission after the caller confirms a Paragraph or Task body. */
export function ordinaryInlineBodyAllowsCaret(
  state: EditorState,
  tree: MarkdownTree,
  scope: MarkdownNode,
  position: number,
): boolean {
  const source = state.doc.sliceString(scope.from, scope.to, "\n");
  if (
    externalSyntaxOwnsCaret(state, tree, position) ||
    inlineMathOwnsCaret(source, scope.from, tree, position, scope) ||
    imageOnlyParagraph(state, scope) ||
    inlineHtmlOwnsCaret(state, scope, position)
  )
    return false;
  if (/^ {0,3}\[\^[^\]\r\n]+\]:/.test(source)) return false;
  for (const match of source.matchAll(/!?\[\[[\s\S]*?(?:\]\]|$)/g)) {
    const from = scope.from + match.index;
    if (from <= position && position <= from + match[0].length) return false;
  }
  return !/^\s*!\[\[[\s\S]*?\]\]\s*$/.test(source);
}

// Adapted from ParaFlow body-enter.ts / planParagraphEnter and its 0BSD
// enter fixtures. ParaFlow owns admission and dispatch; no host projection is imported.
function ordinaryParagraphRow(state: EditorState, position: number): boolean {
  let tree = ensureSyntaxTree(state, state.doc.lineAt(position).to, 50);
  if (!tree) return false;
  let paragraph = null;
  for (const side of [-1, 1] as const) {
    if (
      (side < 0 && position === 0) ||
      (side > 0 && position === state.doc.length)
    )
      continue;
    let node = tree.resolveInner(position, side);
    while (node.parent && (node.type.isAnonymous || node.name === "Escape"))
      node = node.parent;
    if (node.name === "Paragraph" && node.parent?.name === "Document")
      paragraph = node;
    else if (node.parent && node.name !== "Document") return false;
  }
  if (paragraph)
    return ordinaryInlineBodyAllowsCaret(state, tree, paragraph, position);
  tree = ensureSyntaxTree(state, state.doc.length, 50);
  return tree !== null && emptyParagraphAt(state, tree, position);
}

export function planParagraphEnter(
  state: EditorState,
  operation: ParagraphEnterOperation,
): TransactionSpec | null {
  if (
    state.readOnly ||
    state.selection.ranges.length !== 1 ||
    !state.selection.main.empty
  )
    return null;
  const position = state.selection.main.head;
  if (!ordinaryParagraphRow(state, position)) return null;
  const separator = operation === "enter" ? "\n\n" : "\n";
  const split = splitLeadingBodyTabs(
    state.doc,
    state.doc.lineAt(position).from,
    position,
    position,
    separator,
  );
  const change = split?.change ?? {
    from: position,
    to: position,
    insert: separator,
  };
  const caret = split?.caret ?? position + separator.length;
  return {
    changes: { ...change, insert: Text.of(change.insert.split("\n")) },
    selection: EditorSelection.create([EditorSelection.cursor(caret, 1)]),
    annotations: [Transaction.userEvent.of("input"), isolateHistory.of("full")],
    effects: registerEmptyBody.of(caret),
    scrollIntoView: true,
  };
}

export function runParagraphEnter(
  view: EditorView,
  operation: ParagraphEnterOperation,
): boolean {
  if (view.compositionStarted || view.composing) return false;
  const plan = planParagraphEnter(view.state, operation);
  if (!plan) return false;
  view.dispatch(plan);
  return true;
}

function runParagraphTab(view: EditorView): boolean {
  const { state } = view;
  const { empty, head } = state.selection.main;
  if (
    state.readOnly ||
    view.composing ||
    view.compositionStarted ||
    state.selection.ranges.length !== 1 ||
    !empty
  )
    return false;
  const line = state.doc.lineAt(head);
  const textFrom = line.from + (/^[ \t]*/.exec(line.text)?.[0].length ?? 0);
  if (!ordinaryParagraphRow(state, Math.max(head, textFrom))) return false;
  const changes = bodyTabInsertion(state.doc, line.from, head);
  view.dispatch({
    changes,
    selection: EditorSelection.cursor(changes.from + changes.insert.length),
    annotations: [Transaction.userEvent.of("input"), isolateHistory.of("full")],
    scrollIntoView: true,
  });
  return true;
}

function runParagraphTabDelete(
  view: EditorView,
  direction: "backward" | "forward",
): boolean {
  const { state } = view;
  const { empty, head } = state.selection.main;
  if (
    state.readOnly ||
    view.composing ||
    view.compositionStarted ||
    state.selection.ranges.length !== 1 ||
    !empty
  )
    return false;
  const plan = removeLastLeadingBodyTab(
    state.doc,
    state.doc.lineAt(head).from,
    head,
    direction,
  );
  if (!plan || !ordinaryParagraphRow(state, head)) return false;
  view.dispatch({
    changes: plan.change,
    selection: EditorSelection.cursor(plan.caret),
    annotations: [
      Transaction.userEvent.of(`delete.${direction}`),
      isolateHistory.of("full"),
    ],
    scrollIntoView: true,
  });
  return true;
}

const paragraphStateExtension: Extension = [
  emptyBodies,
  EditorState.transactionFilter.of(paragraphSelectionFilter),
  invertedEffects.of((transaction) => {
    if (!transaction.docChanged) return [];
    const before = transaction.startState.field(emptyBodies);
    const after = transaction.state.field(emptyBodies);
    return before.length || after.length ? [restoreEmptyBodies.of(before)] : [];
  }),
];

export function createParagraphStateExtension(): Extension {
  return paragraphStateExtension;
}

export function createParagraphKeymapExtension(): Extension {
  return Prec.highest(
    keymap.of([
      { key: "Enter", run: (view) => runParagraphEnter(view, "enter") },
      {
        key: "Shift-Enter",
        run: (view) => runParagraphEnter(view, "shift-enter"),
      },
      { key: "Tab", run: runParagraphTab },
      {
        key: "Backspace",
        run: (view) => runParagraphTabDelete(view, "backward"),
      },
      { key: "Delete", run: (view) => runParagraphTabDelete(view, "forward") },
    ]),
  );
}

export function createParagraphEditingExtension(): Extension {
  return [createParagraphStateExtension(), createParagraphKeymapExtension()];
}
