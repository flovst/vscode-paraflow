import type { Text } from "@codemirror/state";
import type { Root, Parent, Text as MdastText } from "mdast";
import type { MarkdownTree } from "../editor/markdownContext";
import { decodeString } from "micromark-util-decode-string";
import { fixedTabRanges, FIXED_TAB_CLASS } from "../markdown/fixedTabs";
import { parseWikiLinks } from "./wikiLinks";

/** Decode each original text slice; decoded entities cannot impersonate source tabs. */
export function applyReadingFixedTabs(
  root: Root,
  source: Text,
  tree: MarkdownTree,
): void {
  const ranges = fixedTabRanges(source, tree);
  if (!ranges.length) return;
  const visit = (parent: Parent): void => {
    for (let index = 0; index < parent.children.length; index++) {
      const child = parent.children[index];
      if ("children" in child) visit(child);
      if (child.type !== "text" || !child.position) continue;
      const from = child.position.start.offset!,
        to = child.position.end.offset!;
      // Wiki recognition follows entity/escape decoding; keep its whole token intact.
      const wiki = parseWikiLinks(decodeString(source.sliceString(from, to)), {
        decodeEscapes: false,
      });
      const tabs = ranges.filter((range) => {
        if (range.from < from || to < range.to) return false;
        const offset = decodeString(
          source.sliceString(from, range.from),
        ).length;
        return !wiki.some((token) => token.from <= offset && offset < token.to);
      });
      if (!tabs.length) continue;
      const replacement: MdastText[] = [];
      let cursor = from;
      for (const tab of tabs) {
        if (tab.from > cursor)
          replacement.push({
            type: "text",
            value: decodeString(source.sliceString(cursor, tab.from)),
          });
        replacement.push({
          type: "text",
          value: "\t",
          data: {
            hName: "span",
            hProperties: { className: [FIXED_TAB_CLASS] },
          },
        });
        cursor = tab.to;
      }
      if (cursor < to)
        replacement.push({
          type: "text",
          value: decodeString(source.sliceString(cursor, to)),
        });
      parent.children.splice(index, 1, ...replacement);
      index += replacement.length - 1;
    }
  };
  visit(root);
}
