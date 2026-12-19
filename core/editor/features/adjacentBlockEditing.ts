import { isolateHistory } from "@codemirror/commands";
import { ensureSyntaxTree } from "@codemirror/language";
import {
  EditorSelection,
  Prec,
  Text,
  type EditorState,
} from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { createContainerSource } from "../containerSource";
import { ownsEditorInputTarget } from "../interaction/exactPaste";
import { setHistorySelection } from "../interaction/historySelection";
import {
  documentFrontmatter,
  markdownMathModel,
  type MarkdownNode,
  type MarkdownTree,
} from "../markdownContext";
import { calloutQuoteHeader } from "./callout/sourceModel";
import { codeInputComposing } from "./codeBlock";
import { codeModelInTree } from "./codeBlock/context";
import { codeDraftAt } from "./codeBlock/draft";

function adjacentSibling(node: MarkdownNode, forward: boolean) {
  let candidate = forward ? node.nextSibling : node.prevSibling;
  while (candidate?.name === "QuoteMark")
    candidate = forward ? candidate.nextSibling : candidate.prevSibling;
  return candidate;
}

function paragraphStart(
  state: EditorState,
  tree: MarkdownTree,
  paragraph: MarkdownNode,
) {
  const quote = paragraph.parent;
  const callout =
    quote?.name === "Blockquote" && calloutQuoteHeader(state.doc, quote);
  if (!callout || paragraph.from > callout.headerLine.to) return paragraph.from;
  if (!callout.header || paragraph.to <= callout.headerLine.to) return null;
  const firstBodyLine = state.doc.lineAt(callout.headerLine.to).number + 1;
  return createContainerSource(state.doc, tree).bodyLine(
    paragraph,
    firstBodyLine,
  ).from;
}

function editableBlock(
  state: EditorState,
  tree: MarkdownTree,
  node: MarkdownNode,
) {
  if (node.name === "FencedCode") {
    const model = codeModelInTree(state, tree);
    const index = model.blocks.findIndex(
      ({ syntax }) => syntax.from === node.from && syntax.to === node.to,
    );
    const block = model.blocks[index];
    if (
      !block?.opening ||
      !block.closing ||
      block.opening.mark.from === codeDraftAt(state)?.mark.from
    )
      return null;
    const row = block.rows.at(-1);
    return {
      end: block.closing.line.to,
      appendTo: row?.body.to ?? block.opening.line.to,
      firstCaret: row?.body.to,
      continuationPrefix: (lineNumber: number) =>
        model.continuationPrefix(index, lineNumber),
    };
  }
  if (node.name === "MathBlock") {
    const model = markdownMathModel(state, tree);
    const index = model.expressions.findIndex(
      ({ syntax }) => syntax.from === node.from && syntax.to === node.to,
    );
    const block = model.expressions[index];
    if (!block?.editable) return null;
    const row = block.rows.at(-1);
    return {
      end: state.doc.lineAt(block.closing.from).to,
      appendTo: row?.body.to ?? state.doc.lineAt(block.opening.from).to,
      firstCaret: block.rows[0]?.body.from,
      continuationPrefix: (lineNumber: number) =>
        model.continuationPrefix(index, lineNumber),
    };
  }
  return null;
}

function runAdjacentBlockEdit(view: EditorView, forward: boolean) {
  const { state } = view;
  const { head, empty } = state.selection.main;
  if (
    state.readOnly ||
    !empty ||
    state.selection.ranges.length !== 1 ||
    codeInputComposing(view)
  )
    return false;
  if (forward && head !== state.doc.lineAt(head).to) return false;
  const tree = ensureSyntaxTree(state, state.doc.length, 50);
  if (!tree) return false;
  let paragraph: MarkdownNode | null = tree.resolveInner(
    head,
    forward ? -1 : 1,
  );
  while (paragraph && paragraph.name !== "Paragraph")
    paragraph = paragraph.parent;
  if (!paragraph || head < (documentFrontmatter(state.doc)?.to ?? 0))
    return false;
  if (!/^(Document|Blockquote|ListItem)$/.test(paragraph.parent?.name ?? ""))
    return false;
  const start = paragraphStart(state, tree, paragraph);
  if (start === null || head !== (forward ? paragraph.to : start)) return false;
  const neighbor = adjacentSibling(paragraph, forward);
  if (!neighbor) return false;
  const block = editableBlock(state, tree, neighbor);
  if (!block) return false;

  const changes = [];
  let caret = head;
  if (forward) {
    const following = adjacentSibling(neighbor, true);
    const followingStart =
      following?.name === "Paragraph"
        ? paragraphStart(state, tree, following)
        : null;
    changes.push({ from: head, to: followingStart ?? block.end });
  } else {
    const first = state.doc.lineAt(head);
    const containers = createContainerSource(state.doc, tree);
    const rows = [
      state.doc.sliceString(head, Math.min(first.to, paragraph.to)),
    ];
    const lastLine = state.doc.lineAt(paragraph.to).number;
    for (let number = first.number + 1; number <= lastLine; number++) {
      const line = state.doc.line(number);
      const body = containers.bodyLine(paragraph, number);
      const indent = " ".repeat(body.partialTab?.residualColumns ?? 0);
      // A lazy continuation needs the container prefix once it becomes block content.
      rows.push(
        block.continuationPrefix(number) +
          indent +
          state.doc.sliceString(body.from, Math.min(line.to, paragraph.to)),
      );
    }
    if (block.firstCaret === undefined) {
      const prefix = block.continuationPrefix(first.number);
      rows[0] = prefix + rows[0];
      rows.unshift("");
      caret = block.appendTo + 1 + prefix.length;
    } else {
      caret = block.firstCaret;
    }
    changes.push(
      { from: block.appendTo, insert: Text.of(rows) },
      { from: block.end, to: paragraph.to },
    );
  }
  const selection = EditorSelection.single(caret);
  view.dispatch({
    changes,
    selection,
    effects: setHistorySelection.of(selection),
    annotations: isolateHistory.of("full"),
    userEvent: forward ? "delete.forward" : "delete.backward",
    scrollIntoView: true,
  });
  return true;
}

export const adjacentBlockEditing = Prec.highest(
  EditorView.domEventHandlers({
    keydown(rawEvent, view) {
      const event = rawEvent as KeyboardEvent;
      if (
        (event.key !== "Delete" && event.key !== "Backspace") ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.isComposing ||
        !ownsEditorInputTarget(view, event.target)
      )
        return false;
      return runAdjacentBlockEdit(view, event.key === "Delete");
    },
  }),
);
