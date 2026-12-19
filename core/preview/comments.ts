import type { Parent, Root } from "mdast";
import type { Extension as FromMarkdownExtension } from "mdast-util-from-markdown";
import type { Construct, State } from "micromark-util-types";
import type { Plugin } from "unified";
import type { MarkdownComment } from "../markdown/comments";

declare module "micromark-util-types" {
  interface TokenTypeMap {
    paraflowComment: "paraflowComment";
    paraflowCommentLine: "paraflowCommentLine";
  }
}

export const remarkCommentSyntax: Plugin<[readonly MarkdownComment[]], Root> =
  function (comments) {
    const obsidian = comments.filter((comment) => comment.obsidian);
    if (!obsidian.length) return;
    const byStart = new Map(obsidian.map((comment) => [comment.from, comment]));
    const construct = (block: boolean): Construct => ({
      name: "paraflowComment",
      tokenize(effects, ok, nok) {
        const range = byStart.get(this.now().offset);
        if (!range || range.block !== block) return nok;
        let inLine = false;
        const consume: State = (code) => {
          if (this.now().offset === range.to) {
            if (inLine) effects.exit("paraflowCommentLine");
            effects.exit("paraflowComment");
            return ok(code);
          }
          if (code === null) return nok(code);
          const lineEnding =
            block && (code === -5 || code === -4 || code === -3);
          if (lineEnding) {
            if (inLine) effects.exit("paraflowCommentLine");
            inLine = false;
            effects.enter("lineEnding");
            effects.consume(code);
            effects.exit("lineEnding");
          } else {
            if (block && !inLine) {
              effects.enter("paraflowCommentLine");
              inLine = true;
            }
            effects.consume(code);
          }
          return consume;
        };
        return (code) => {
          effects.enter("paraflowComment");
          return consume(code);
        };
      },
    });
    const fromMarkdown: FromMarkdownExtension = {
      enter: {
        paraflowComment(token) {
          this.enter({ type: "html", value: "" }, token);
        },
      },
      exit: {
        paraflowComment(token) {
          this.exit(token);
        },
      },
    };
    const data = this.data();
    (data.micromarkExtensions ??= []).push({
      text: { 37: construct(false) },
      ...(obsidian.some((comment) => comment.block)
        ? { flow: { 37: construct(true) } }
        : {}),
    });
    (data.fromMarkdownExtensions ??= []).push(fromMarkdown);
  };

export const remarkHideComments: Plugin<[], Root> = () => (root) => {
  const visit = (parent: Parent): boolean => {
    let removed = false;
    for (let index = parent.children.length - 1; index >= 0; index--) {
      const child = parent.children[index];
      if (
        (child.type === "html" &&
          (child.value === "" || /^<!--[\s\S]*?-->\s*$/.test(child.value))) ||
        ("children" in child &&
          visit(child) &&
          child.type === "paragraph" &&
          child.children.every(
            (part) => part.type === "text" && !part.value.trim(),
          ))
      ) {
        parent.children.splice(index, 1);
        removed = true;
      }
    }
    return removed;
  };
  visit(root);
};
