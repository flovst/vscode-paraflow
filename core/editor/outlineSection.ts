import { isolateHistory } from "@codemirror/commands";
import { type EditorState, type TransactionSpec } from "@codemirror/state";
import { rawHtmlOwnedPositions } from "./features/paragraph";
import {
  documentFrontmatter,
  type MarkdownNode,
  type MarkdownTree,
} from "./markdownContext";

export type OutlineDrop = "before" | "child" | "after";

export interface OutlineSectionMove {
  from: number;
  target: number;
  placement: OutlineDrop;
}

interface SectionHeading {
  node: MarkdownNode;
  kind: string;
  level: number;
  lineStart: number;
}

export function outlineSectionMove(
  state: EditorState,
  tree: MarkdownTree,
  move: OutlineSectionMove,
): TransactionSpec | undefined {
  const { doc } = state;
  const frontmatterEnd = documentFrontmatter(doc)?.to ?? 0;
  const candidates: SectionHeading[] = [];
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    const match = /^(ATX|Setext)Heading([1-6])$/.exec(node.name);
    if (match && node.from >= frontmatterEnd) {
      candidates.push({
        node,
        kind: match[1],
        level: Number(match[2]),
        lineStart: doc.lineAt(node.from).from,
      });
    }
  }

  const htmlOwned = rawHtmlOwnedPositions(
    state,
    tree,
    candidates.map(({ node }) => node.from),
  );
  const headings = candidates.filter(({ node }) => !htmlOwned.has(node.from));
  const sourceIndex = headings.findIndex(({ node }) => node.from === move.from);
  const targetIndex = headings.findIndex(
    ({ node }) => node.from === move.target,
  );
  if (sourceIndex < 0 || targetIndex < 0) return;

  const source = headings[sourceIndex];
  const target = headings[targetIndex];
  const sectionEnd = (index: number) =>
    headings.findIndex(
      (heading, next) => next > index && heading.level <= headings[index].level,
    );
  const endIndex = sectionEnd(sourceIndex);
  const start = source.lineStart;
  const end = endIndex === -1 ? doc.length : headings[endIndex].lineStart;
  if (target.lineStart >= start && target.lineStart < end) return;

  const targetEndIndex = sectionEnd(targetIndex);
  const destination =
    move.placement === "before"
      ? target.lineStart
      : targetEndIndex === -1
        ? doc.length
        : headings[targetEndIndex].lineStart;
  const offset =
    target.level + Number(move.placement === "child") - source.level;
  if (!offset && destination >= start && destination <= end) return;
  let section = doc.sliceString(start, end);
  if (offset) {
    const subtree = headings.slice(
      sourceIndex,
      endIndex < 0 ? headings.length : endIndex,
    );
    if (subtree.some(({ level }) => level + offset < 1 || level + offset > 6))
      return;

    let relocated = "";
    let cursor = start;
    for (const heading of subtree) {
      const { node, kind, level } = heading;
      const first = doc.lineAt(node.from);
      const nextLevel = level + offset;
      if (kind === "ATX") {
        relocated += doc.sliceString(cursor, node.from) + "#".repeat(nextLevel);
        cursor = node.from + level;
      } else {
        const underline = doc.lineAt(node.to);
        if (nextLevel <= 2) {
          relocated +=
            doc.sliceString(cursor, underline.from) +
            underline.text.replace(/^[ \t]*[-=]+/, (marker) =>
              marker.replace(/[-=]/g, nextLevel === 1 ? "=" : "-"),
            );
        } else {
          // ATX titles occupy a single source line.
          const text = doc
            .sliceString(node.from, underline.from - 1)
            .replace(/[ \t]*\n[ \t]*/g, " ")
            .replace(/([ \t])(#+)([ \t]*)$/, "$1\\$2$3");
          relocated +=
            doc.sliceString(cursor, first.from) +
            doc.sliceString(first.from, node.from) +
            "#".repeat(nextLevel) +
            " " +
            text;
        }
        cursor = underline.to;
      }
    }
    section = relocated + doc.sliceString(cursor, end);
  }

  const placeBefore = destination < start;
  const between = placeBefore
    ? doc.sliceString(destination, start)
    : destination > end
      ? doc.sliceString(end, destination)
      : "";
  const firstPart = placeBefore ? section : between;
  const secondPart = placeBefore ? between : section;
  const originalFirst = placeBefore ? between : section;
  const originalLast = placeBefore ? section : between;
  const trailingLines = /(?:\n[ \t]*)+$/;
  let separator = trailingLines.exec(originalFirst)?.[0] ?? "\n";
  const ending = trailingLines.exec(originalLast)?.[0] ?? "";
  const firstBody = firstPart.replace(trailingLines, "");
  const from = placeBefore ? destination : start;
  const to = placeBefore || !between ? end : destination;
  const sourceIsSetext = source.kind === "Setext" && source.level + offset <= 2;
  const sourceIsFirst = placeBefore || !between;
  const firstIsSetext = sourceIsFirst
    ? sourceIsSetext
    : headings[endIndex].kind === "Setext";
  const secondIsSetext = placeBefore
    ? target.kind === "Setext"
    : sourceIsSetext;
  // Setext titles can absorb preceding paragraph lines across a single newline.
  const prefix =
    from && firstIsSetext && doc.lineAt(from - 1).text.trim() ? "\n" : "";
  if (between && secondIsSetext && separator.indexOf("\n", 1) < 0)
    separator += "\n";
  const body = between
    ? firstBody + separator + secondPart.replace(trailingLines, "") + ending
    : section;
  const insert = prefix + body;
  if (insert === doc.sliceString(from, to)) return;

  return {
    changes: { from, to, insert },
    selection: {
      anchor:
        from +
        prefix.length +
        (sourceIsFirst ? 0 : firstBody.length + separator.length),
    },
    annotations: isolateHistory.of("full"),
    userEvent: "move.outline-section",
    scrollIntoView: true,
  };
}
