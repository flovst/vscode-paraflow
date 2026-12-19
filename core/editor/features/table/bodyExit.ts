import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { createContainerSource } from "../../containerSource";
import { externalSyntaxRanges } from "../../markdownContext";
import { rawHtmlOwnsCaret } from "../paragraph";
import { listContext } from "../structuredList/context";
import { listFoldAnchors, listFoldRange } from "../structuredList/folding";
import type { TableTarget } from "./transaction";
import type { TableBlockOwner } from "./blockOwner";
import { htmlTableContext } from "./htmlContext";
import { calloutHiddenRanges } from "../callout/folding";
import {
  calloutBodyAllowsRange,
  calloutSourceIndex,
  type CalloutRange,
} from "../callout/sourceModel";

type TableBodyExit =
  | { kind: "body"; position: number; title?: CalloutRange }
  | { kind: "virtual" }
  | null;

export function tableBodyExit(
  state: EditorState,
  target: TableTarget,
  direction: -1 | 1,
): TableBodyExit {
  return tableBlockBodyExit(
    state,
    {
      kind: "markdown",
      target,
      syntax: target.model.tables[target.table].syntax,
    },
    direction,
  );
}

export function tableBlockBodyExit(
  state: EditorState,
  owner: TableBlockOwner,
  direction: -1 | 1,
): TableBodyExit {
  const tree = syntaxTree(state);
  const ownerFrom = state.doc.lineAt(owner.syntax.from).from,
    ownerTo = state.doc.lineAt(owner.syntax.to).to;
  const boundary = state.doc.lineAt(
    direction < 0 ? owner.syntax.from : owner.syntax.to,
  );
  const blocks: { from: number; to: number; exit: TableBodyExit }[] = [];
  const external = externalSyntaxRanges(state, tree);
  const htmlOwners = htmlTableContext(state)?.tables ?? [];
  const lists = listContext(state)?.model;
  const listFolds = lists
    ? listFoldAnchors(state).map((from) => listFoldRange(lists, from)!)
    : [];
  const folds = [...listFolds, ...calloutHiddenRanges(state)];
  const callouts = calloutSourceIndex(state.doc, tree);
  tree.iterate({
    enter(ref) {
      if (
        !/^(?:Paragraph|Task|(?:ATX|Setext)Heading[1-6]|FencedCode|CodeBlock|MathBlock|Table|HTMLBlock|HorizontalRule|LinkReference|FootnoteDefinition)$/.test(
          ref.name,
        )
      )
        return;
      const first = state.doc.lineAt(ref.from),
        last = state.doc.lineAt(ref.to);
      if (first.from <= ownerTo && last.to >= ownerFrom) {
        // An exact HTML owner may span nodes or share a node with opaque HTML.
        for (const range of [
          { from: first.from, to: ownerFrom - 1 },
          { from: ownerTo + 1, to: last.to },
        ]) {
          if (
            range.from < range.to &&
            state.sliceDoc(range.from, range.to).trim()
          )
            blocks.push({ ...range, exit: null });
        }
        return false;
      }
      let exit: TableBodyExit = null;
      if (
        /^(?:Paragraph|Task|(?:ATX|Setext)Heading[1-6])$/.test(ref.name) &&
        !htmlOwners.some(
          (entry) =>
            entry.table.syntax.from < ref.to &&
            entry.table.syntax.to > ref.from,
        ) &&
        !external.some(
          (range) => range.from <= ref.from && ref.from <= range.to,
        ) &&
        !folds.some((range) => range.from < ref.from && ref.from <= range.to) &&
        !rawHtmlOwnsCaret(state, tree, ref.from)
      ) {
        let ordinary = true;
        for (let parent = ref.node.parent; parent; parent = parent.parent) {
          if (
            !/^(?:Document|ListItem|BulletList|OrderedList|Blockquote)$/.test(
              parent.name,
            )
          )
            ordinary = false;
        }
        const bodyEdge = direction > 0 ? ref.from : ref.to;
        const title = callouts.callouts.find(
          (callout) =>
            callout.header &&
            callout.headerLine.from <= bodyEdge &&
            bodyEdge <= callout.headerLine.to,
        )?.header?.title;
        if (ordinary && title) {
          exit = {
            kind: "body",
            position: direction > 0 ? title.from : title.to,
            title,
          };
        } else if (
          ordinary &&
          calloutBodyAllowsRange(callouts, {
            from: bodyEdge,
            to: bodyEdge,
          })
        ) {
          const text = state.sliceDoc(ref.from, first.to);
          const prefix =
            ref.name === "Task"
              ? (/^\[[ xX]\][ \t]*/.exec(text)?.[0].length ?? 0)
              : ref.name.startsWith("ATX")
                ? /^#{1,6}[ \t]*/.exec(text)![0].length
                : 0;
          const closing = ref.name.startsWith("ATX")
            ? /[ \t]+#+[ \t]*$/.exec(text)
            : null;
          const position =
            direction > 0
              ? ref.from + prefix
              : ref.name.startsWith("Setext")
                ? state.doc.line(last.number - 1).to
                : closing
                  ? Math.max(ref.from + prefix, ref.from + closing.index)
                  : ref.to;
          exit = { kind: "body", position };
        }
      }
      blocks.push({ from: first.from, to: last.to, exit });
      return false;
    },
  });
  const adjacent =
    direction > 0
      ? blocks.find((block) => block.from > boundary.to)
      : blocks.findLast((block) => block.to < boundary.from);
  if (adjacent) return adjacent.exit;
  const tail =
    direction > 0
      ? state.sliceDoc(boundary.to)
      : state.sliceDoc(0, boundary.from);
  // An opaque neighbouring block is never skipped in search of a distant body.
  if (!/^[\s>]*$/.test(tail)) return null;
  if ((tail.match(/\n/g)?.length ?? 0) >= 2)
    return { kind: "body", position: direction > 0 ? state.doc.length : 0 };
  return { kind: "virtual" };
}

export function tableExitInsertion(
  state: EditorState,
  target: TableTarget,
  direction: -1 | 1,
  text: string,
) {
  return tableBlockExitInsertion(
    state,
    {
      kind: "markdown",
      target,
      syntax: target.model.tables[target.table].syntax,
    },
    direction,
    text,
  );
}

export function tableBlockExitInsertion(
  state: EditorState,
  owner: TableBlockOwner,
  direction: -1 | 1,
  text: string,
) {
  const tree = syntaxTree(state);
  const line = state.doc.lineAt(
    direction < 0 ? owner.syntax.from : owner.syntax.to,
  );
  let prefix = "";
  if (owner.kind === "markdown") {
    let node = tree.resolveInner(owner.syntax.from, 1);
    while (node.name !== "Table") node = node.parent!;
    prefix = createContainerSource(state.doc, tree).continuationPrefix(
      node,
      line.number,
    );
  } else
    prefix =
      owner.target.context.tables[owner.target.table].table
        .continuationPrefix ?? "";
  const normalized = text
    .replace(/\r\n?/g, "\n")
    .replaceAll("\n", "\n" + prefix);
  if (direction < 0) {
    const leading = state.sliceDoc(0, line.from);
    const reuseLeading = line.from > 0 && !prefix;
    const from = reuseLeading
      ? 0
      : owner.kind === "html" && !prefix
        ? line.from
        : owner.syntax.from;
    return {
      from,
      to: from,
      insert:
        normalized +
        (reuseLeading && leading.includes("\n")
          ? "\n"
          : `\n${prefix}\n${prefix}`),
      caret: from + normalized.length,
    };
  }
  const tail = state.sliceDoc(line.to);
  if (!prefix && /^\n*$/.test(tail)) {
    // A root EOF exit shares the ordinary virtual paragraph serialization.
    return { from: line.to, to: state.doc.length, insert: "\n\n" + normalized + "\n\n", caret: line.to + 2 + normalized.length };
  }
  const separator = tail.includes("\n")
    ? `\n${prefix}`
    : `\n${prefix}\n${prefix}`;
  const from = state.doc.length;
  return {
    from,
    to: from,
    insert: separator + normalized,
    caret: from + separator.length + normalized.length,
  };
}
