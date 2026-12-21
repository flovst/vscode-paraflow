import type { Text } from "@codemirror/state";
import type { Tree } from "@lezer/common";
import type { MarkdownConfig } from "@lezer/markdown";
import { editorFrontmatter } from "./frontmatter";
import { documentText } from "./documentText";

export const obsidianCommentGrammar: MarkdownConfig = {
  defineNodes: [
    "ObsidianComment",
    { name: "ObsidianCommentBlock", block: true },
  ],
  parseInline: [
    {
      name: "ObsidianComment",
      after: "InlineCode",
      parse(context, next, from) {
        if (next !== 37 || context.char(from + 1) !== 37) return -1;
        const close = context.text.indexOf("%%", from + 2 - context.offset);
        if (close < 0) return -1;
        return context.addElement(
          context.elt("ObsidianComment", from, context.offset + close + 2),
        );
      },
    },
  ],
};

export interface MarkdownComment {
  readonly from: number;
  readonly to: number;
  readonly obsidian: boolean;
  readonly block: boolean;
}

export function markdownComments(doc: Text, tree: Tree): MarkdownComment[] {
  const source = documentText(doc);
  if (!source.includes("%%") && !source.includes("<!--")) return [];
  const metadataEnd =
    editorFrontmatter({
      length: doc.length,
      read: (from, to) => doc.sliceString(from, to),
    })?.to ?? 0;
  const comments: MarkdownComment[] = [];
  tree.iterate({
    enter(node) {
      if (node.to <= metadataEnd) return false;
      const obsidian =
        node.name === "ObsidianComment" || node.name === "ObsidianCommentBlock";
      const block =
        node.name === "CommentBlock" || node.name === "ObsidianCommentBlock";
      if (obsidian || node.name === "Comment" || node.name === "CommentBlock") {
        if (node.from >= metadataEnd)
          comments.push({ from: node.from, to: node.to, obsidian, block });
        return false;
      }
    },
  });
  return comments;
}
