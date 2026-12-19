import type { Text } from "@codemirror/state";
import type { Root } from "mdast";
import type { Extension as FromMarkdownExtension } from "mdast-util-from-markdown";
import type { Construct, State } from "micromark-util-types";
import type { Plugin } from "unified";
import type { MarkdownTree } from "../editor/markdownContext";
import { inlineHtmlElementRanges } from "../markdown/inlineHtml";
import {
  parseWikiImageEmbed,
  type WikiImageEmbed,
} from "../markdown/wikiImage";

declare module "micromark-util-types" {
  interface TokenTypeMap {
    paraflowWikiImage: "paraflowWikiImage";
  }
}

export const remarkWikiImages: Plugin<[Text, MarkdownTree], Root> = function (
  text,
  tree,
) {
  const source = text.toString();
  if (!source.includes("![[")) return;
  const rawHtml = inlineHtmlElementRanges(tree.topNode, source);
  const images = new Map<number, WikiImageEmbed & { to: number }>();
  tree.iterate({
    enter({ name, from, to, node }) {
      if (name !== "Image") return;
      if (rawHtml.some((range) => range.from <= from && to <= range.to))
        return false;
      let tableCell = false;
      for (let parent = node.parent; parent; parent = parent.parent) {
        if (parent.name === "TableCell") tableCell = true;
      }
      const embed = parseWikiImageEmbed(
        source.slice(from, to),
        from,
        tableCell,
      );
      if (embed) images.set(from, { ...embed, to });
      return false;
    },
  });
  if (!images.size) return;
  const construct: Construct = {
    name: "paraflowWikiImage",
    tokenize(effects, ok, nok) {
      const embed = images.get(this.now().offset);
      if (!embed) return nok;
      const consume: State = (code) => {
        if (this.now().offset === embed.to) {
          effects.exit("paraflowWikiImage");
          return ok(code);
        }
        if (code === null) return nok(code);
        effects.consume(code);
        return consume;
      };
      return (code) => {
        effects.enter("paraflowWikiImage");
        return consume(code);
      };
    },
  };
  const fromMarkdown: FromMarkdownExtension = {
    enter: {
      paraflowWikiImage(token) {
        const embed = images.get(token.start.offset)!;
        this.enter(
          {
            type: "image",
            url: embed.path,
            alt: embed.alt,
            data: {
              hProperties: {
                dataMdWikiImage: embed.path,
                ...(embed.width === undefined ? {} : { width: embed.width }),
              },
            },
          },
          token,
        );
      },
    },
    exit: {
      paraflowWikiImage(token) {
        this.exit(token);
      },
    },
  };
  const data = this.data();
  (data.micromarkExtensions ??= []).push({ text: { 33: construct } });
  (data.fromMarkdownExtensions ??= []).push(fromMarkdown);
};
