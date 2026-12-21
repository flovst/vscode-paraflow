import type { Text } from "@codemirror/state";
import { documentText } from "../../../markdown/documentText";
import {
  createContainerSource,
  partialTabExpansion,
} from "../../containerSource";
import type { MarkdownNode, MarkdownTree } from "../../markdownContext";
import type { CodeBlock, CodeBlockModel, CodeRange } from "./model";
import { markdownColumns } from "../structuredList/prefix";
import { calloutForQuote, calloutSourceIndex } from "../callout/sourceModel";

function span(range: CodeRange): CodeRange {
  return { from: range.from, to: range.to };
}

export function buildCodeBlockModel(
  source: Text,
  tree: MarkdownTree,
  excluded: readonly CodeRange[] = [],
): CodeBlockModel {
  const containers = () => createContainerSource(source, tree);
  const blocks: CodeBlock[] = [];
  const nodes: MarkdownNode[] = [];
  const pathFor = (node: MarkdownNode): MarkdownNode[] => {
    const path: MarkdownNode[] = [];
    for (let part = node.parent; part; part = part.parent)
      if (part.name === "Blockquote" || part.name === "ListItem")
        path.unshift(part);
    return path;
  };
  const listDirectOrigin = (node: MarkdownNode): number => {
    const initial = source.lineAt(node.from);
    return (
      containers().ancestors(node, initial).findLast((part) => part.prefix)
        ?.prefix?.to ?? initial.from
    );
  };
  const listWidth = (node: MarkdownNode): number => {
    const initial = source.lineAt(node.from);
    return containers().listIndentColumns(node, initial, listDirectOrigin(node));
  };
  const codeIndent = (node: MarkdownNode): number => {
    if (node.name === "CodeBlock") return 4;
    const mark = node.getChild("CodeMark")!;
    const line = source.lineAt(mark.from);
    return (
      markdownColumns(source.sliceString(line.from, mark.from)) -
      containers().contentColumn(node, line.number)
    );
  };
  const visit = (node: MarkdownNode): void => {
    if (node.name === "FencedCode" || node.name === "CodeBlock") {
      if (
        excluded.some((range) => range.from < node.to && range.to > node.from)
      )
        return;
      const marks = node.getChildren("CodeMark");
      const opening = marks[0] ?? null;
      const closing = marks[1] ?? null;
      const info = node.getChild("CodeInfo");
      const language = info
        ? /\S+/.exec(source.sliceString(info.from, info.to))
        : null;
      let first =
        source.lineAt(opening?.from ?? node.from).number + (opening ? 1 : 0);
      const last =
        source.lineAt(closing?.from ?? node.to).number - (closing ? 1 : 0);
      const texts = node.getChildren("CodeText");
      if (
        node.name === "CodeBlock" &&
        node.parent?.name === "ListItem" &&
        source.lineAt(node.parent.getChild("ListMark")!.from).number === first
      ) {
        // The parser can start an indented block in an empty marker's padding.
        const content = texts
          .map((part) => {
            const offset = /[^ \t\r\n]/.exec(
              source.sliceString(part.from, part.to),
            );
            return offset ? part.from + offset.index : null;
          })
          .find((position) => position !== null);
        if (content === undefined) return;
        first = source.lineAt(content).number;
      }
      const rows = [];
      for (let number = first; number <= last; number += 1) {
        const line = source.line(number);
        const ancestors = containers().ancestors(node, line);
        const origin =
          ancestors.findLast((part) => part.prefix)?.prefix?.to ?? line.from;
        const text = texts.find(
          (part) => part.from < line.to && part.to > line.from,
        );
        const { from, partialTab } = containers().bodyLine(
          node,
          number,
          codeIndent(node),
          text ? Math.max(text.from, line.from) : origin,
        );
        rows.push({
          line: span(line),
          body: { from, to: line.to },
          lineNumber: number,
          ancestors,
          partialTab,
        });
      }
      nodes.push(node);
      blocks.push({
        kind: node.name === "FencedCode" ? "fenced" : "indented",
        syntax: span(node),
        opening: opening
          ? { line: span(source.lineAt(opening.from)), mark: span(opening) }
          : null,
        closing: closing
          ? { line: span(source.lineAt(closing.from)), mark: span(closing) }
          : null,
        info: info ? span(info) : null,
        language:
          info && language
            ? {
                from: info.from + language.index,
                to: info.from + language.index + language[0].length,
              }
            : null,
        rows,
      });
      return;
    }
    if (
      !/^(?:Document|Blockquote|BulletList|OrderedList|ListItem)$/.test(
        node.name,
      )
    )
      return;
    if (node.name === "Blockquote") {
      const callout = calloutForQuote(calloutSourceIndex(source, tree), node.from);
      if (callout && !callout.header) return;
    }
    for (let child = node.firstChild; child; child = child.nextSibling)
      visit(child);
  };
  // Fences need a run of at least three markers. Indented code needs
  // four columns of whitespace, including after a list or quote prefix.
  if (/`{3}|~{3}| {4}|\t/.test(documentText(source))) visit(tree.topNode);
  return {
    source,
    blocks,
    containerLine: (block, lineNumber) =>
      containers().ancestors(nodes[block], source.line(lineNumber)),
    listSource: (block, ancestorIndex) => {
      const node = pathFor(nodes[block])[ancestorIndex];
      const line = source.lineAt(node.from);
      const origin = containers().listOrigin(node, line);
      const directOrigin = listDirectOrigin(node);
      const mark = node.getChild("ListMark")!;
      const list = node.parent!;
      let previous = list.prevSibling;
      while (previous?.name === "QuoteMark") previous = previous.prevSibling;
      return {
        origin,
        mark: span(mark),
        paragraphBefore:
          list.firstChild?.from === node.from &&
          previous?.name === "Paragraph" &&
          source.lineAt(previous.to).number + 1 === line.number,
        indentColumns: listWidth(node),
        residualColumns: containers().listResidualColumns(
          node,
          line,
          directOrigin,
        ),
        leadingColumns:
          markdownColumns(source.sliceString(line.from, mark.from)) -
          markdownColumns(source.sliceString(line.from, directOrigin)),
      };
    },
    continuationPrefix: (block, lineNumber) =>
      containers().continuationPrefix(
        nodes[block],
        lineNumber,
        codeIndent(nodes[block]),
      ),
  };
}

export function codeBodyAt(
  model: CodeBlockModel,
  position: number,
): { block: number; row: number } | null {
  for (let block = 0; block < model.blocks.length; block += 1) {
    const rows = model.blocks[block].rows;
    for (let row = 0; row < rows.length; row += 1)
      if (
        (rows[row].body.from <= position && position <= rows[row].body.to) ||
        rows[row].partialTab?.from === position
      )
        return { block, row };
  }
  return null;
}

export function codeBodyText(model: CodeBlockModel, block: number): string {
  return model.blocks[block].rows
    .map((_, row) => codeBodyLineText(model, block, row))
    .join("\n");
}

export function codeBodyLineText(
  model: CodeBlockModel,
  block: number,
  row: number,
): string {
  const line = model.blocks[block].rows[row];
  return (
    " ".repeat(line.partialTab?.residualColumns ?? 0) +
    model.source.sliceString(line.body.from, line.body.to)
  );
}

export function codePartialTabExpansion(
  model: CodeBlockModel,
  block: number,
  row: number,
): { from: number; to: number; insert: string; bodyOffset: number } | null {
  const line = model.blocks[block].rows[row];
  return partialTabExpansion(model.source, line.line.from, line.partialTab);
}
