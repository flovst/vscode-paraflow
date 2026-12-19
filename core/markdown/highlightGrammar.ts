import type { MarkdownConfig } from "@lezer/markdown";

const delimiter = { resolve: "Highlight", mark: "HighlightMark" };

export const highlightGrammar: MarkdownConfig = {
  defineNodes: ["Highlight", "HighlightMark"],
  parseInline: [
    {
      name: "Highlight",
      parse(cx, next, from) {
        if (
          next !== 61 ||
          cx.char(from + 1) !== 61 ||
          cx.char(from - 1) === 61 ||
          cx.char(from + 2) === 61
        )
          return -1;
        return cx.addDelimiter(
          delimiter,
          from,
          from + 2,
          /^\S/u.test(cx.slice(from + 2, from + 3)),
          /^\S/u.test(cx.slice(from - 1, from)),
        );
      },
    },
  ],
};
