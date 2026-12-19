import { isolateHistory } from "@codemirror/commands";
import { ensureSyntaxTree, language } from "@codemirror/language";
import {
  Text,
  Transaction,
  type ChangeSpec,
  type EditorState,
  type TransactionSpec,
} from "@codemirror/state";
import { externalSyntaxRanges, type MarkdownNode } from "../../markdownContext";
import { buildImageSourceIndex } from "../image/sourceModel";
import { rawHtmlOwnedPositions } from "../paragraph";

export type HeadingLevel = 0 | 1 | 2 | 3 | 4 | 5 | 6;

function selectedBlock(state: EditorState, node: MarkdownNode): boolean {
  const from = state.doc.lineAt(node.from).from;
  const to = state.doc.lineAt(node.to).to;
  return state.selection.ranges.some((range) =>
    range.empty
      ? from <= range.head && range.head <= to
      : range.from < to && range.to > from,
  );
}

function containsHtml(node: MarkdownNode): boolean {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === "HTMLTag" || containsHtml(child)) return true;
  }
  return false;
}

function ordinaryBody(state: EditorState, body: string): boolean {
  if (!body.trim()) return true;
  const tree = state.facet(language)!.parser.parse(body);
  const node = tree.topNode.firstChild;
  return (
    node?.name === "Paragraph" &&
    !node.nextSibling &&
    !containsHtml(node) &&
    buildImageSourceIndex(Text.of([body]), tree).images.length === 0
  );
}

/** One source transaction; multiline paragraphs retain their existing owner. */
export function planHeadingLevel(
  state: EditorState,
  level: HeadingLevel,
): TransactionSpec | null {
  if (state.readOnly) return null;
  const tree = ensureSyntaxTree(state, state.doc.length, 50);
  if (!tree) return null;
  const candidates: MarkdownNode[] = [];
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling)
    if (
      (node.name === "Paragraph" ||
        /^(ATX|Setext)Heading[1-6]$/.test(node.name)) &&
      selectedBlock(state, node)
    )
      candidates.push(node);
  if (!candidates.length) return null;

  const excluded = externalSyntaxRanges(state, tree);
  const htmlOwned = rawHtmlOwnedPositions(
    state,
    tree,
    candidates.map((node) => node.from),
    excluded,
  );
  const images = buildImageSourceIndex(state.doc, tree).images;
  const edits: ChangeSpec[] = [];
  for (const node of candidates) {
    if (
      htmlOwned.has(node.from) ||
      containsHtml(node) ||
      excluded.some(
        (range) => range.from <= node.to && node.from <= range.to,
      ) ||
      images.some(
        (image) => image.block.from <= node.from && node.to <= image.block.to,
      )
    )
      continue;
    const first = state.doc.lineAt(node.from);
    const last = state.doc.lineAt(node.to);
    if (/^ATXHeading[1-6]$/.test(node.name)) {
      const prefix = /^( {0,3})(#{1,6})([ \t]+|$)/.exec(first.text)!;
      const from = first.from + prefix[1].length;
      if (level === 0) {
        const contentFrom = first.from + prefix[0].length;
        const closing = /[ \t]+#+[ \t]*$/.exec(first.text);
        const contentTo = closing
          ? Math.max(contentFrom, first.from + closing.index)
          : first.to;
        if (
          !ordinaryBody(
            state,
            prefix[1] + state.sliceDoc(contentFrom, contentTo),
          )
        )
          continue;
        edits.push({ from, to: contentFrom, insert: "" });
        if (closing)
          edits.push({
            from: Math.max(contentFrom, first.from + closing.index),
            to: first.to,
            insert: "",
          });
      } else if (level !== prefix[2].length)
        edits.push({
          from,
          to: from + prefix[2].length,
          insert: "#".repeat(level),
        });
    } else if (/^SetextHeading[12]$/.test(node.name)) {
      if (
        last.number !== first.number + 1 ||
        Number(node.name.at(-1)) === level
      )
        continue;
      if (level === 0 && !ordinaryBody(state, first.text)) continue;
      if (level > 0 && /[ \t]+#+[ \t]*$/.test(first.text)) continue;
      if (level > 0)
        edits.push({ from: node.from, insert: `${"#".repeat(level)} ` });
      edits.push({ from: first.to, to: last.to, insert: "" });
    } else if (
      level > 0 &&
      first.number === last.number &&
      !/[ \t]+#+[ \t]*$/.test(first.text)
    )
      edits.push({ from: node.from, insert: `${"#".repeat(level)} ` });
  }
  if (!edits.length) return null;
  const changes = state.changes(edits);
  return {
    changes,
    selection: state.selection.map(changes, 1),
    annotations: [
      Transaction.userEvent.of("input.heading-level"),
      isolateHistory.of("full"),
    ],
    scrollIntoView: true,
  };
}
