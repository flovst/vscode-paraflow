import type {
  Element,
  InlineContext,
  MarkdownConfig,
  MarkdownParser,
} from "@lezer/markdown";

const bodyParsers = new WeakMap<MarkdownParser, MarkdownParser>();

/** Resolve consecutive parts before the stock matcher can reuse a tilde. */
export const tildeChainGrammar: MarkdownConfig = {
  defineNodes: ["TildeChainStrikethrough"],
  parseInline: [
    {
      name: "TildeChain",
      before: "Strikethrough",
      parse(cx, next, from) {
        if (next !== 126) return -1;
        const parts: { from: number; to: number; width: number }[] = [];
        let cursor = from;
        while (cx.char(cursor) === 126) {
          const part = nextPart(cx, cursor);
          if (!part) break;
          parts.push(part);
          cursor = part.to;
        }
        if (
          parts.length < 2 &&
          !(parts.length && cx.slice(from, from + 3) === "~~~")
        )
          return -1;
        for (const part of parts) {
          const strike = part.width === 2;
          const name = strike ? "TildeChainStrikethrough" : "Subscript";
          const mark = strike ? "StrikethroughMark" : "SubscriptMark";
          const bodyFrom = part.from + part.width,
            bodyTo = part.to - part.width;
          const body: Element[] = strike
            ? cx.parser.parseInline(cx.slice(bodyFrom, bodyTo), bodyFrom)
            : escapes(cx, bodyFrom, bodyTo);
          cx.addElement(
            cx.elt(name, part.from, part.to, [
              cx.elt(mark, part.from, bodyFrom),
              ...body,
              cx.elt(mark, bodyTo, part.to),
            ]),
          );
        }
        return cursor;
      },
    },
  ],
};

function nextPart(cx: InlineContext, from: number) {
  for (const width of [2, 1]) {
    if (width === 2 && cx.char(from + 1) !== 126) continue;
    // Parse the strike's remaining inline text without tilde matching, so its
    // existing code/link/math owners claim their delimiters before the chain.
    let inlines: Element[] = [];
    if (width === 2) {
      let parser = bodyParsers.get(cx.parser);
      if (!parser) {
        parser = cx.parser.configure({
          remove: ["TildeChain", "Strikethrough", "Subscript"],
        });
        bodyParsers.set(cx.parser, parser);
      }
      inlines = parser.parseInline(
        cx.slice(from + width, cx.end),
        from + width,
      );
    }
    for (let close = from + width; close < cx.end; close++) {
      const inline = inlines.find(
        (node) => node.from <= close && close < node.to,
      );
      if (inline) {
        close = inline.to - 1;
        continue;
      }
      const code = cx.char(close);
      if (code === 92) {
        close++;
        continue;
      }
      if (code === 32 || code === 9 || code === 10 || code === 13) break;
      if (
        close > from + width &&
        cx.slice(close, close + width) === "~".repeat(width)
      )
        return { from, to: close + width, width };
    }
  }
  return undefined;
}

function escapes(cx: InlineContext, from: number, to: number): Element[] {
  const result: Element[] = [];
  for (let position = from; position < to; position++) {
    if (cx.char(position) === 92) {
      result.push(cx.elt("Escape", position, position + 2));
      position++;
    }
  }
  return result;
}
