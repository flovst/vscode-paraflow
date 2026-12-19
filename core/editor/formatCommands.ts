import { isolateHistory } from "@codemirror/commands";
import { ensureSyntaxTree, language } from "@codemirror/language";
import { shorthandRangeAt } from "../markdown/shorthand";
import {
  EditorSelection,
  Text,
  Transaction,
  type ChangeSpec,
  type EditorState,
  type SelectionRange,
  type TransactionSpec,
} from "@codemirror/state";
import {
  externalSyntaxRanges,
  type MarkdownNode,
  type MarkdownTree,
} from "./markdownContext";
import { buildImageSourceIndex } from "./features/image/sourceModel";
import { rawHtmlOwnedPositions } from "./features/paragraph";
import { buildQuoteModel } from "./features/quote/sourceModel";
import { buildListModel } from "./features/structuredList/sourceModel";
import { ownedIndentChanges } from "./features/structuredList/editPlan";
import { planListCheckbox } from "./features/structuredList/enter";
import { markdownColumns } from "./features/structuredList/prefix";

export type EditorFormatCommand =
  | "bold"
  | "italic"
  | "strikethrough"
  | "highlight"
  | "inline-code"
  | "clear-formatting"
  | "blockquote"
  | "bullet-list"
  | "ordered-list"
  | "task"
  | "insert-code-block"
  | "insert-math-block";

interface FormatContext {
  state: EditorState;
  tree: MarkdownTree;
  selection: SelectionRange;
  blocks: readonly MarkdownNode[];
  excluded: readonly { from: number; to: number }[];
  htmlOwned: ReadonlySet<number>;
  images: readonly { block: { from: number; to: number } }[];
}

const markNames = new Map([
  ["bold", "StrongEmphasis"],
  ["italic", "Emphasis"],
  ["strikethrough", "Strikethrough"],
  ["highlight", "Highlight"],
  ["inline-code", "InlineCode"],
]);
const markNodeNames = new Set(markNames.values());
const emphasisMarkers = new Map([
  ["bold", "**"],
  ["italic", "*"],
  ["strikethrough", "~~"],
  ["highlight", "=="],
]);

function formatNodeName(name: string): string {
  return name === "TildeChainStrikethrough" ? "Strikethrough" : name;
}

function descendants(node: MarkdownNode): MarkdownNode[] {
  const result: MarkdownNode[] = [];
  const visit = (current: MarkdownNode): void => {
    for (let child = current.firstChild; child; child = child.nextSibling) {
      result.push(child);
      visit(child);
    }
  };
  visit(node);
  return result;
}

function touches(selection: SelectionRange, from: number, to: number): boolean {
  return selection.empty
    ? from <= selection.head && selection.head <= to
    : selection.from < to && from < selection.to;
}

function ordinary(context: FormatContext, block: MarkdownNode): boolean {
  return (
    !context.htmlOwned.has(block.from) &&
    !context.excluded.some(
      (range) => range.from <= block.to && block.from <= range.to,
    ) &&
    !context.images.some(
      (image) => image.block.from <= block.from && block.to <= image.block.to,
    ) &&
    !descendants(block).some((node) => node.name === "HTMLTag")
  );
}

function transaction(
  context: FormatContext,
  command: EditorFormatCommand,
  edits: readonly ChangeSpec[],
  selection?: EditorSelection,
): TransactionSpec | null {
  if (!edits.length) return null;
  const changes = context.state.changes(edits);
  return {
    changes,
    selection: selection ?? context.state.selection.map(changes, 1),
    annotations: [
      Transaction.userEvent.of(`input.${command}`),
      isolateHistory.of("full"),
    ],
    scrollIntoView: true,
  };
}

function markerBody(
  context: FormatContext,
  node: MarkdownNode,
): { from: number; to: number } {
  if (node.name === "Link") {
    const marks = node.getChildren("LinkMark");
    return { from: marks[0].to, to: marks[1].from };
  }
  let from = node.firstChild!.to;
  let to = node.lastChild!.from;
  if (node.name === "InlineCode") {
    const body = context.state.sliceDoc(from, to);
    if (body.startsWith(" ") && body.endsWith(" ") && !/^ +$/.test(body)) {
      from++;
      to--;
    }
  }
  return { from, to };
}

function removeMark(context: FormatContext, node: MarkdownNode): ChangeSpec[] {
  const { from, to } = markerBody(context, node);
  return [
    { from: node.from, to: from, insert: "" },
    { from: to, to: node.to, insert: "" },
  ];
}

function inlineScope(context: FormatContext, command?: EditorFormatCommand) {
  const { state, selection, tree } = context;
  let block: MarkdownNode | null = tree.resolveInner(selection.from, 1);
  while (
    block &&
    !/^(?:Paragraph|Task|(?:ATX|Setext)Heading[1-6])$/.test(block.name)
  )
    block = block.parent;
  block ??=
    context.blocks
      .flatMap((node) => [node, ...descendants(node)])
      .find(
        (node) =>
          /^(?:Paragraph|Task|(?:ATX|Setext)Heading[1-6])$/.test(node.name) &&
          state.doc.lineAt(node.from).from <= selection.from &&
          selection.to <= state.doc.lineAt(node.to).to,
      ) ?? null;
  if (!block || !ordinary(context, block)) return null;
  const line = state.doc.lineAt(selection.from);
  if (state.doc.lineAt(selection.to).number !== line.number) return null;
  const blockFrom = state.doc.lineAt(block.from).from;
  const blockTo = state.doc.lineAt(block.to).to;
  let bodyFrom = blockFrom;
  let bodyTo = blockTo;
  let inList = false;
  let inQuote = false;
  const quoteAncestors = new Set<number>();
  for (
    let ancestor = block.parent;
    ancestor?.parent;
    ancestor = ancestor.parent
  ) {
    if (
      !/^(?:Task|ListItem|BulletList|OrderedList|Blockquote)$/.test(
        ancestor.name,
      )
    )
      return null;
    if (ancestor.name === "ListItem") inList = true;
    if (ancestor.name === "Blockquote") {
      inQuote = true;
      quoteAncestors.add(ancestor.from);
    }
  }
  let hasListRow = false;
  if (inList) {
    const model = buildListModel(state.doc, tree, context.excluded);
    const row = model.rows.find((entry) => entry.line.from === line.from);
    if (row) {
      if (selection.to > row.body.to) return null;
      hasListRow = true;
      bodyFrom = Math.max(bodyFrom, row.body.from);
    } else if (!inQuote) return null;
  }
  if (inQuote) {
    const model = buildQuoteModel(state.doc, tree, context.excluded);
    const row = model.rows.find((entry) => entry.line.from === line.from);
    if (
      (!row && !hasListRow) ||
      model.opaque.some(
        (leaf) =>
          /Callout/.test(leaf.kind) &&
          quoteAncestors.has(model.quotes[leaf.quote].syntax.from),
      )
    )
      return null;
    if (row) bodyFrom = Math.max(bodyFrom, row.bodyFrom);
  }
  if (/^ATXHeading/.test(block.name)) {
    bodyFrom =
      line.from + /^ {0,3}#{1,6}(?:[ \t]+|$)/.exec(line.text)![0].length;
    const closing = /[ \t]+#+[ \t]*$/.exec(line.text);
    bodyTo = closing ? Math.max(bodyFrom, line.from + closing.index) : line.to;
  } else if (/^SetextHeading/.test(block.name))
    bodyTo = state.doc.lineAt(block.to).from - 1;
  if (selection.from < bodyFrom || selection.to > bodyTo) return null;
  if (
    rawHtmlOwnedPositions(
      state,
      tree,
      [selection.from, selection.to],
      context.excluded,
    ).size
  )
    return null;
  const children = descendants(block);
  const codeMark = children.find(
    (node) =>
      node.name === "InlineCode" &&
      node.from <= selection.from &&
      selection.to <= node.to,
  );
  if (
    children.some((node) => {
      if (
        !/^(?:MathInline|Image|URL|LinkTitle|Autolink|HTMLTag)$/.test(
          node.name,
        ) ||
        !touches(selection, node.from, node.to)
      )
        return false;
      if (
        !/^(?:URL|LinkTitle)$/.test(node.name) ||
        node.parent?.name !== "Link"
      )
        return true;
      const body =
        command === "clear-formatting"
          ? markerBody(context, node.parent)
          : node.parent;
      return !(selection.from <= body.from && body.to <= selection.to);
    })
  )
    return null;
  return { children, codeMark, blockFrom, blockTo };
}

function inlineFormatEdits(
  context: FormatContext,
  command: EditorFormatCommand,
): readonly ChangeSpec[] | null {
  const scope = inlineScope(context, command);
  if (!scope) return null;
  const { children, codeMark, blockFrom, blockTo } = scope;
  const { state, selection } = context;
  if (codeMark && command !== "inline-code" && command !== "clear-formatting")
    return null;
  const nodeName = markNames.get(command);
  const selectedMarks = children.filter((node) => {
    const name = formatNodeName(node.name);
    if (nodeName ? name !== nodeName : !markNodeNames.has(name)) return false;
    if (
      node.name === "Highlight" &&
      !shorthandRangeAt(state.doc, context.tree, node.from, node.to)
    )
      return false;
    const body = markerBody(context, node);
    if (command === "clear-formatting" && !selection.empty) {
      // Inline delimiters and link targets at the edges are not unselected text.
      for (;;) {
        const nested = children.find(
          (child) =>
            (markNodeNames.has(formatNodeName(child.name)) ||
              child.name === "Link") &&
            child.from === body.from,
        );
        if (!nested) break;
        body.from = markerBody(context, nested).from;
      }
      for (;;) {
        const nested = children.find(
          (child) =>
            (markNodeNames.has(formatNodeName(child.name)) ||
              child.name === "Link") &&
            child.to === body.to,
        );
        if (!nested) break;
        body.to = markerBody(context, nested).to;
      }
    }
    return selection.empty
      ? body.from <= selection.head && selection.head <= body.to
      : (selection.from <= body.from && body.to <= selection.to) ||
          (command === "highlight" &&
            node.name === "Highlight" &&
            body.from <= selection.from &&
            selection.to <= body.to);
  });
  if (command === "clear-formatting") {
    const edits = selectedMarks.flatMap((node) => removeMark(context, node));
    return edits.length ? edits : null;
  }
  const [existing] = selectedMarks;
  if (existing) return removeMark(context, existing);
  if (selection.empty || codeMark) return null;
  if (
    children.some(
      (node) =>
        node.name === "InlineCode" && touches(selection, node.from, node.to),
    )
  )
    return null;

  let from = selection.from;
  let to = selection.to;
  let selected = state.sliceDoc(from, to);
  let opening: string;
  let closing: string;
  if (command === "inline-code") {
    const longest = Math.max(
      0,
      ...Array.from(selected.matchAll(/`+/g), (match) => match[0].length),
    );
    const fence = "`".repeat(longest + 1);
    const pad =
      selected.startsWith("`") ||
      selected.endsWith("`") ||
      (selected.startsWith(" ") &&
        selected.endsWith(" ") &&
        !/^ +$/.test(selected));
    opening = fence + (pad ? " " : "");
    closing = (pad ? " " : "") + fence;
  } else {
    const leading = /^\s*/.exec(selected)![0].length;
    const trailing = /\s*$/.exec(selected)![0].length;
    from += leading;
    to -= trailing;
    if (from >= to) return null;
    selected = state.sliceDoc(from, to);
    opening = closing = emphasisMarkers.get(command)!;
  }
  const insert = opening + selected + closing;
  const blockText =
    state.sliceDoc(blockFrom, from) + insert + state.sliceDoc(to, blockTo);
  const parsed = state.facet(language)!.parser.parse(blockText);
  const markedFrom = from - blockFrom;
  const markedTo = markedFrom + insert.length;
  let valid = false;
  if (command === "highlight") {
    const source = Text.of(blockText.split("\n"));
    valid =
      shorthandRangeAt(source, parsed, markedFrom, markedTo)?.kind ===
      "highlight";
  } else {
    parsed.iterate({
      enter(node) {
        if (
          formatNodeName(node.name) === nodeName &&
          node.from === markedFrom &&
          node.to === markedTo
        )
          valid = true;
      },
    });
  }
  if (!valid) return null;
  return [
    { from, insert: opening },
    { from: to, insert: closing },
  ];
}

function emptyGap(context: FormatContext): boolean {
  const { state, selection } = context;
  if (!selection.empty) return false;
  const line = state.doc.lineAt(selection.head);
  return (
    !line.text.trim() &&
    !context.blocks.some(
      (block) => block.from <= line.to && line.from <= block.to,
    ) &&
    !context.excluded.some(
      (range) => range.from <= line.to && line.from <= range.to,
    ) &&
    !rawHtmlOwnedPositions(
      state,
      context.tree,
      [selection.head],
      context.excluded,
    ).size
  );
}

function insertBlock(
  context: FormatContext,
  command: "insert-code-block" | "insert-math-block",
): TransactionSpec | null {
  const { state, selection } = context;
  const selectedBlocks = context.blocks.filter((block) =>
    touches(selection, block.from, block.to),
  );
  if (
    !emptyGap(context) &&
    (!selectedBlocks.length ||
      selectedBlocks.some(
        (block) => block.name !== "Paragraph" || !ordinary(context, block),
      ))
  )
    return null;
  if (
    selectedBlocks.some((block) =>
      descendants(block).some(
        (node) =>
          /^(?:StrongEmphasis|Emphasis|Strikethrough|InlineCode|MathInline|Subscript|Superscript|Image|Link|HTMLTag)$/.test(
            formatNodeName(node.name),
          ) &&
          [selection.from, selection.to].some(
            (position) => node.from < position && position < node.to,
          ),
      ),
    )
  )
    return null;
  const selected = state.sliceDoc(selection.from, selection.to);
  const fence =
    command === "insert-math-block"
      ? "$$"
      : "`".repeat(
          Math.max(
            3,
            ...Array.from(
              selected.matchAll(/`+/g),
              (match) => match[0].length + 1,
            ),
          ),
        );
  const body = fence + "\n" + selected + "\n" + fence;
  const parsed = state.facet(language)!.parser.parse(body);
  const owner = parsed.topNode.firstChild;
  if (
    !owner ||
    owner.name !==
      (command === "insert-code-block" ? "FencedCode" : "MathBlock") ||
    owner.to !== body.length ||
    owner.nextSibling
  )
    return null;
  const left = state.sliceDoc(Math.max(0, selection.from - 2), selection.from);
  const right = state.sliceDoc(
    selection.to,
    Math.min(state.doc.length, selection.to + 2),
  );
  const before =
    !selection.from || left.endsWith("\n\n")
      ? ""
      : left.endsWith("\n")
        ? "\n"
        : "\n\n";
  const after =
    selection.to === state.doc.length || right.startsWith("\n\n")
      ? ""
      : right.startsWith("\n")
        ? "\n"
        : "\n\n";
  const from = selection.from + before.length + fence.length + 1;
  const to = from + selected.length;
  return transaction(
    context,
    command,
    [
      { from: selection.from, insert: before + fence + "\n" },
      { from: selection.to, insert: "\n" + fence + after },
    ],
    EditorSelection.single(
      selection.anchor <= selection.head ? from : to,
      selection.anchor <= selection.head ? to : from,
    ),
  );
}

function structureCommand(
  context: FormatContext,
  command: "blockquote" | "bullet-list" | "ordered-list" | "task",
): TransactionSpec | null {
  const { state, selection, tree, excluded } = context;
  const edits: ChangeSpec[] = [];
  const model = buildListModel(state.doc, tree, excluded);
  if (
    command === "task" &&
    state.doc.lineAt(selection.from).number ===
      state.doc.lineAt(selection.to).number
  ) {
    const row = model.rows.find(
      (entry) => entry.line.from === state.doc.lineAt(selection.from).from,
    );
    if (row) {
      const item = model.items[row.item];
      if (
        item.prefix.taskToken &&
        !rawHtmlOwnedPositions(state, tree, [item.syntax.from], excluded).size
      ) {
        const plan = planListCheckbox(
          model,
          item.prefix.taskToken.from,
          selection,
          excluded,
        );
        if (plan) return transaction(context, command, plan.changes);
      }
    }
  }
  const items = model.items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => touches(selection, item.owned.from, item.owned.to));
  if (
    items.some(
      ({ item, index }) =>
        item.parent !== null ||
        item.containerPath.length ||
        model.items.some((child) => child.parent === index) ||
        model.opaque.some((leaf) => leaf.item === index),
    )
  )
    return null;
  if (
    rawHtmlOwnedPositions(
      state,
      tree,
      items.map(({ item }) => item.syntax.from),
      excluded,
    ).size
  )
    return null;
  const removeList =
    items.length > 0 &&
    items.every(({ item }) =>
      command === "bullet-list"
        ? item.prefix.kind === "unordered"
        : command === "ordered-list" && item.prefix.kind === "ordered",
    );
  for (const { item, index } of items) {
    if (command === "blockquote") return null;
    const prefix = item.prefix;
    if (command === "task" && prefix.taskToken) {
      const plan = planListCheckbox(
        model,
        prefix.taskToken.from,
        selection,
        excluded,
      )!;
      edits.push(...plan.changes);
      continue;
    }
    const from = prefix.full.from + prefix.indentText.length;
    const to = prefix.full.to;
    const insert = removeList
      ? ""
      : command === "task"
        ? prefix.markerText + prefix.separatorText + "[ ] "
        : command === "ordered-list"
          ? "1. "
          : "- ";
    edits.push({ from, to, insert });
    const delta =
      markdownColumns(prefix.indentText + insert) - prefix.bodyColumn;
    edits.push(...ownedIndentChanges(model, index, delta));
  }
  if (command === "blockquote") {
    const quotes = buildQuoteModel(state.doc, tree, excluded);
    for (const quote of quotes.quotes.filter((entry) =>
      touches(selection, entry.syntax.from, entry.syntax.to),
    )) {
      if (
        quote.parent !== null ||
        quote.listAncestor ||
        quotes.opaque.some(
          (leaf) => leaf.quote === quotes.quotes.indexOf(quote),
        )
      )
        return null;
      if (
        rawHtmlOwnedPositions(state, tree, [quote.syntax.from], excluded).size
      )
        return null;
      edits.push(
        ...quote.prefixes.map((prefix) => ({ ...prefix, insert: "" })),
      );
    }
  }
  const paragraphs = context.blocks.filter(
    (block) =>
      block.name === "Paragraph" &&
      ordinary(context, block) &&
      touches(selection, block.from, block.to),
  );
  let orderedValue = 0;
  for (const block of paragraphs) {
    const first = state.doc.lineAt(block.from);
    const last = state.doc.lineAt(block.to);
    const marker =
      command === "blockquote"
        ? "> "
        : command === "bullet-list"
          ? "- "
          : command === "task"
            ? "- [ ] "
            : `${++orderedValue}. `;
    const rows = [marker + state.sliceDoc(block.from, first.to)];
    for (let number = first.number + 1; number <= last.number; number++)
      rows.push(
        (command === "blockquote" ? "> " : " ".repeat(marker.length)) +
          state.doc.line(number).text,
      );
    const generated = Text.of(rows);
    const parsed = state.facet(language)!.parser.parse(generated.toString());
    if (command === "blockquote") {
      if (
        parsed.topNode.firstChild?.name !== "Blockquote" ||
        buildQuoteModel(generated, parsed).opaque.length
      )
        continue;
    } else {
      const generatedList = buildListModel(generated, parsed);
      const expected =
        command === "task"
          ? "task"
          : command === "ordered-list"
            ? "ordered"
            : "unordered";
      if (
        generatedList.items.length !== 1 ||
        generatedList.items[0].prefix.kind !== expected ||
        generatedList.opaque.length
      )
        continue;
    }
    edits.push({ from: block.from, insert: marker });
    for (let number = first.number + 1; number <= last.number; number++)
      edits.push({
        from: state.doc.line(number).from,
        insert: command === "blockquote" ? "> " : " ".repeat(marker.length),
      });
  }
  if (!edits.length && emptyGap(context)) {
    const line = state.doc.lineAt(selection.head);
    if (!/^ {0,3}$/.test(state.sliceDoc(line.from, selection.head)))
      return null;
    const marker =
      command === "blockquote"
        ? "> "
        : command === "bullet-list"
          ? "- "
          : command === "task"
            ? "- [ ] "
            : "1. ";
    edits.push({ from: selection.head, insert: marker });
  }
  return transaction(context, command, edits);
}

function formatContext(state: EditorState): FormatContext | null {
  if (state.readOnly || state.selection.ranges.length !== 1) return null;
  const tree = ensureSyntaxTree(state, state.doc.length, 50);
  if (!tree) return null;
  const blocks: MarkdownNode[] = [];
  for (let block = tree.topNode.firstChild; block; block = block.nextSibling)
    blocks.push(block);
  const excluded = externalSyntaxRanges(state, tree);
  return {
    state,
    tree,
    selection: state.selection.main,
    blocks,
    excluded,
    htmlOwned: rawHtmlOwnedPositions(
      state,
      tree,
      blocks.map((block) => block.from),
      excluded,
    ),
    images: buildImageSourceIndex(state.doc, tree).images,
  };
}

function canEditInlineScope(context: FormatContext): boolean {
  const { state } = context;
  if (emptyGap(context)) {
    const line = state.doc.lineAt(state.selection.main.head);
    return /^ {0,3}$/.test(
      state.sliceDoc(line.from, state.selection.main.head),
    );
  }
  const scope = inlineScope(context);
  return (
    !!scope &&
    !scope.children.some(
      (node) =>
        node.name === "InlineCode" &&
        touches(context.selection, node.from, node.to),
    )
  );
}

/** Resource actions share inline source ownership with formatting commands. */
export function canEditInlineMarkdown(state: EditorState): boolean {
  const context = formatContext(state);
  return context !== null && canEditInlineScope(context);
}

export function planEditorFormatCommand(
  state: EditorState,
  command: EditorFormatCommand,
): TransactionSpec | null {
  const context = formatContext(state);
  if (!context) return null;
  if (command === "insert-code-block" || command === "insert-math-block")
    return insertBlock(context, command);
  if (
    command === "blockquote" ||
    command === "bullet-list" ||
    command === "ordered-list" ||
    command === "task"
  )
    return structureCommand(context, command);
  const edits = inlineFormatEdits(context, command);
  return edits && transaction(context, command, edits);
}

export function canFormatAfterInput(
  state: EditorState,
  command: EditorFormatCommand,
): boolean {
  const { head } = state.selection.main;
  const probe = state.update({
    changes: { from: head, insert: "x" },
    selection: EditorSelection.range(head, head + 1),
    filter: false,
  }).state;
  return planEditorFormatCommand(probe, command) !== null;
}
