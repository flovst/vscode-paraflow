import type { Literal, Parent, PhrasingContent, Root } from "mdast";
import type { Element } from "hast";
import type { Extension as FromMarkdownExtension } from "mdast-util-from-markdown";
import type { Construct, State } from "micromark-util-types";
import type { Handler } from "mdast-util-to-hast";
import type { Plugin } from "unified";
import { shorthandBody, type ShorthandRange } from "../markdown/shorthand";

interface ReadingShorthand extends Literal {
  type: "paraflowShorthand";
  kind: "subscript" | "superscript";
}

interface ReadingHighlight extends Parent {
  type: "paraflowHighlight";
  children: PhrasingContent[];
}

declare module "mdast" {
  interface PhrasingContentMap {
    paraflowShorthand: ReadingShorthand;
    paraflowHighlight: ReadingHighlight;
  }
  interface RootContentMap {
    paraflowShorthand: ReadingShorthand;
    paraflowHighlight: ReadingHighlight;
  }
}
declare module "micromark-util-types" {
  interface TokenTypeMap {
    paraflowShorthand: "paraflowShorthand";
    paraflowHighlight: "paraflowHighlight";
    paraflowHighlightSequence: "paraflowHighlightSequence";
  }
}

/** Register a render-local adapter; positions come from the shared Lezer tree. */
export const remarkShorthand: Plugin<[readonly ShorthandRange[]], Root> =
  function (ranges) {
    const byStart = new Map(ranges.map((range) => [range.from, range]));
    const construct: Construct = {
      name: "paraflowShorthand",
      tokenize(effects, ok, nok) {
        const range = byStart.get(this.now().offset);
        if (!range) return nok;
        const type =
          range.kind === "strikethrough"
            ? "strikethrough"
            : range.kind === "highlight"
              ? "paraflowHighlight"
              : "paraflowShorthand";
        const sequence =
          type === "strikethrough"
            ? "strikethroughSequence"
            : type === "paraflowHighlight"
              ? "paraflowHighlightSequence"
              : null;
        let inBody = false;
        const consume: State = (code) => {
          const position = this.now().offset;
          if (position === range.to) {
            if (sequence) effects.exit(sequence);
            effects.exit(type);
            return ok(code);
          }
          if (code === null) return nok(code);
          if (sequence) {
            if (position === range.body.from && !inBody) {
              effects.exit(sequence);
              effects.enter("chunkText", { contentType: "text" });
              inBody = true;
            }
            if (position === range.body.to && inBody) {
              effects.exit("chunkText");
              effects.enter(sequence);
              inBody = false;
            }
          }
          effects.consume(code);
          return consume;
        };
        return (code) => {
          effects.enter(type);
          if (sequence) effects.enter(sequence);
          return consume(code);
        };
      },
    };
    const fromMarkdown: FromMarkdownExtension = {
      enter: {
        paraflowHighlight(token) {
          this.enter({ type: "paraflowHighlight", children: [] }, token);
        },
        paraflowShorthand(token) {
          const range = byStart.get(token.start.offset)!;
          this.enter(
            {
              type: "paraflowShorthand",
              kind: range.kind as ReadingShorthand["kind"],
              value: "",
            },
            token,
          );
        },
      },
      exit: {
        paraflowHighlight(token) {
          this.exit(token);
        },
        paraflowShorthand(token) {
          const node = this.stack.at(-1)! as ReadingShorthand;
          node.value = shorthandBody(
            this.sliceSerialize(token, false).slice(1, -1),
          );
          this.exit(token);
        },
      },
    };
    const data = this.data();
    (data.micromarkExtensions ??= []).push({
      text: { 61: construct, 94: construct, 126: construct },
    });
    (data.fromMarkdownExtensions ??= []).push(fromMarkdown);
  };

export const readingShorthandHandler: Handler = (
  state,
  node: ReadingShorthand | ReadingHighlight,
) => {
  if (node.type === "paraflowHighlight") {
    const mark: Element = {
      type: "element",
      tagName: "mark",
      properties: {},
      children: state.all(node),
    };
    state.patch(node, mark);
    return mark;
  }
  const element: Element = {
    type: "element",
    tagName: node.kind === "subscript" ? "sub" : "sup",
    properties: { className: [`paraflow-live-${node.kind}`] },
    children: [{ type: "text", value: node.value }],
  };
  state.patch(node, element);
  return element;
};
