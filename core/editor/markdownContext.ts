import { ensureSyntaxTree } from "@codemirror/language";
import type { EditorState, Text } from "@codemirror/state";
import { createContainerSource } from "./containerSource";
import { editorFrontmatter } from "../markdown/frontmatter";
import { documentText } from "../markdown/documentText";
import { calloutCandidate } from "../markdown/calloutHeader";
import {
  buildFootnoteSourceIndex,
  type FootnoteSourceIndex,
} from "../markdown/footnoteSource";
import {
  buildMathSourceModel,
  rebaseMathSource,
  type MathSourceModel,
  type MathRange,
} from "../markdown/mathSource";

export type MarkdownTree = NonNullable<ReturnType<typeof ensureSyntaxTree>>;
export type MarkdownNode = MarkdownTree["topNode"];

export function ordinaryNodeAt(tree: MarkdownTree, position: number): boolean {
  const node = tree.resolveInner(position, 1);
  return node.name === "Paragraph" && node.parent?.name === "Document";
}

function ordinaryContainer(state: EditorState, node: MarkdownNode): boolean {
  for (let ancestor = node.parent; ancestor; ancestor = ancestor.parent) {
    if (ancestor.name === "Task") continue;
    if (ancestor.name === "Blockquote") {
      if (node.name === "MathBlock") continue;
      const firstLine = state.doc.lineAt(ancestor.from);
      let content = ancestor.firstChild;
      while (content?.name === "QuoteMark" && content.from <= firstLine.to)
        content = content.nextSibling;
      if (
        content?.name === "Paragraph" &&
        content.from <= firstLine.to &&
        calloutCandidate.test(state.doc.sliceString(content.from, firstLine.to))
      )
        return false;
    } else if (
      !/^(?:Document|BulletList|OrderedList|ListItem)$/.test(ancestor.name)
    )
      return false;
  }
  return true;
}

const fullFrontmatter = new WeakMap<
  Text,
  ReturnType<typeof editorFrontmatter>
>();

export function documentFrontmatter(source: Text, through = source.length) {
  if (through === source.length) {
    const cached = fullFrontmatter.get(source);
    if (cached !== undefined) return cached;
  }
  const range = editorFrontmatter(
    { length: source.length, read: (from, to) => source.sliceString(from, to) },
    through,
  );
  if (through === source.length) fullFrontmatter.set(source, range);
  return range;
}

const mathModels = new WeakMap<Text, WeakMap<MarkdownTree, MathSourceModel>>();
const footnoteIndices = new WeakMap<
  Text,
  WeakMap<MarkdownTree, FootnoteSourceIndex>
>();
const completeExternalRanges = new WeakMap<
  Text,
  WeakMap<MarkdownTree, readonly Readonly<{ from: number; to: number }>[]>
>();

export function markdownFootnoteIndex(
  state: EditorState,
  tree: MarkdownTree,
): FootnoteSourceIndex {
  let indices = footnoteIndices.get(state.doc);
  if (!indices) footnoteIndices.set(state.doc, (indices = new WeakMap()));
  const cached = indices.get(tree);
  if (cached) return cached;
  const index = documentText(state.doc).includes("[^")
    ? buildFootnoteSourceIndex(state.doc, tree)
    : { source: state.doc, tree, definitions: [], references: [] };
  indices.set(tree, index);
  return index;
}

/** Math identity comes exclusively from this document's supplied grammar tree. */
export function markdownMathModel(
  state: EditorState,
  tree: MarkdownTree,
  reuse?: { previous: MathSourceModel; from: number; delta: number },
): MathSourceModel {
  let models = mathModels.get(state.doc);
  if (!models) mathModels.set(state.doc, (models = new WeakMap()));
  const cached = models.get(tree);
  if (cached) return cached;
  if (reuse) {
    const model = rebaseMathSource(reuse.previous, state.doc, tree, reuse);
    models.set(tree, model);
    return model;
  }
  if (!documentText(state.doc).includes("$")) {
    const model = { source: state.doc, tree, expressions: [], continuationPrefix: () => "" };
    models.set(tree, model);
    return model;
  }
  const literal: MathRange[] = [];
  const metadata = documentFrontmatter(state.doc);
  if (metadata) literal.push(metadata);
  tree.iterate({
    enter(node) {
      if (
        /^(?:InlineCode|FencedCode|CodeBlock|HTMLBlock|HTMLTag|URL|LinkTitle|Autolink)$/.test(
          node.name,
        )
      ) {
        literal.push({ from: node.from, to: node.to });
        return false;
      }
    },
  });
  const model = buildMathSourceModel(state.doc, tree, literal);
  models.set(tree, model);
  return model;
}

// Ranges include their line-end position, including an EOF caret.
export function externalSyntaxRanges(
  state: EditorState,
  tree: MarkdownTree,
  through: number = state.doc.length,
): readonly Readonly<{ from: number; to: number }>[] {
  let complete:
    | WeakMap<MarkdownTree, readonly Readonly<{ from: number; to: number }>[]>
    | undefined;
  if (through === state.doc.length) {
    complete = completeExternalRanges.get(state.doc);
    if (!complete)
      completeExternalRanges.set(state.doc, (complete = new WeakMap()));
    const cached = complete.get(tree);
    if (cached) return cached;
  }
  const limit = state.doc.lineAt(through).to;
  const ranges: Array<{ from: number; to: number }> = [];
  const metadata = documentFrontmatter(state.doc, limit);
  if (metadata) ranges.push({ from: 0, to: metadata.to });
  const text = documentText(state.doc);
  if (!text.includes("$$") && !text.includes("[^")) {
    complete?.set(tree, ranges);
    return ranges;
  }
  const containers = createContainerSource(state.doc, tree, limit);
  tree.iterate({
    to: limit,
    enter(ref) {
      if (ref.from > limit) return false;
      if (ref.name !== "MathBlock" && ref.name !== "FootnoteDefinition") return;
      const node = ref.node;
      if (
        (metadata && node.from < metadata.to) ||
        !ordinaryContainer(state, node)
      )
        return false;
      const first = state.doc.lineAt(node.from);
      const path = containers.ancestors(node, first);
      const from =
        path.some((part) => part.kind === "quote") ||
        path.some(
          (part) =>
            part.kind === "list" &&
            state.doc.lineAt(part.syntax.from).from === first.from,
        )
          ? node.from
          : first.from;
      let to = limit;
      if (node.to <= limit) {
        const last = state.doc.lineAt(node.to);
        to = last.to;
        if (node.name === "FootnoteDefinition") {
          for (
            let number = last.number + 1;
            number <= state.doc.lineAt(limit).number;
            number++
          ) {
            const line = state.doc.line(number);
            const path = containers.ancestors(node, line);
            if (
              path.some(
                (part) =>
                  part.kind === "quote" &&
                  (!part.prefix || line.from > part.syntax.to),
              )
            )
              break;
            const body = containers.bodyLine(node, number);
            if (!/^[ \t]*$/.test(state.doc.sliceString(body.from, line.to)))
              break;
            to = line.to;
          }
        }
      }
      ranges.push({ from, to });
      return false;
    },
  });
  ranges.sort((left, right) => left.from - right.from);
  const merged: Array<{ from: number; to: number }> = [];
  for (const range of ranges) {
    const previous = merged.at(-1);
    if (previous && range.from <= previous.to + 1)
      previous.to = Math.max(previous.to, range.to);
    else merged.push(range);
  }
  complete?.set(tree, merged);
  return merged;
}

export function externalSyntaxOwnsCaret(
  state: EditorState,
  tree: MarkdownTree,
  position: number,
): boolean {
  return externalSyntaxRanges(state, tree, position).some(
    (range) => range.from <= position && position <= range.to,
  );
}
