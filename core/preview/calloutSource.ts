import type { Text } from "@codemirror/state";
import type {
  Root as MdastRoot,
  Nodes,
  Paragraph,
  PhrasingContent,
  Blockquote,
} from "mdast";
import type { Root as HastRoot, Element, ElementContent, Parents } from "hast";
import { decodeString } from "micromark-util-decode-string";
import type { MarkdownTree, MarkdownNode } from "../editor/markdownContext";
import { createContainerSource } from "../editor/containerSource";
import {
  calloutSourceIndex,
  type CalloutRange,
} from "../editor/features/callout/sourceModel";
import { calloutAppearance } from "../editor/features/callout/appearance";
import { inlineHtmlDepthChange } from "./inlineHtmlScope";

export interface ReadingCalloutDescriptor {
  readonly id: number;
  readonly rawType: string;
  readonly collapsed: boolean | null;
}
interface ReadingCallout {
  readonly quote: CalloutRange;
  readonly title: CalloutRange;
  readonly descriptor: ReadingCalloutDescriptor;
}
export type ReadingCallouts = readonly ReadingCallout[];
const extent = (node: { position?: Nodes["position"] }): CalloutRange | null =>
  node.position?.start.offset !== undefined &&
  node.position.end.offset !== undefined
    ? { from: node.position.start.offset, to: node.position.end.offset }
    : null;
const same = (a: CalloutRange | null, b: CalloutRange) =>
  a?.from === b.from && a.to === b.to;

export function applyReadingCallouts(
  root: MdastRoot,
  source: Text,
  tree: MarkdownTree,
): ReadingCallouts {
  const index = calloutSourceIndex(source, tree);
  const containers = createContainerSource(source, tree);
  const point = (offset: number) => {
    const line = source.lineAt(offset);
    return { line: line.number, column: offset - line.from + 1, offset };
  };
  const position = (range: CalloutRange) => ({
    start: point(range.from),
    end: point(range.to),
  });
  const pending: {
    quote: Blockquote;
    children: Blockquote["children"];
    record: ReadingCallout;
  }[] = [];
  const visit = (
    node: Nodes,
    path: { kind: "quote" | "list"; syntax: CalloutRange }[],
  ) => {
    const bounds = extent(node);
    if (node.type === "blockquote" && bounds) {
      const candidate = index.callouts.find((c) => same(bounds, c.syntax));
      const header = candidate?.header;
      const paragraph = node.children[0];
      if (
        header &&
        (paragraph?.type === "paragraph" || paragraph?.type === "heading")
      ) {
        let owner: MarkdownNode | undefined;
        const find = (n: MarkdownNode) => {
          if (
            n.name === "Blockquote" &&
            n.from === bounds.from &&
            n.to === bounds.to
          )
            owner = n;
          else
            for (let child = n.firstChild; child; child = child.nextSibling)
              find(child);
        };
        find(tree.topNode);
        const paragraphOwner =
          paragraph.type === "heading"
            ? (owner?.getChild("SetextHeading1") ??
              owner?.getChild("SetextHeading2"))
            : owner?.getChild("Paragraph");
        const owners = paragraphOwner
          ? containers
              .ancestors(paragraphOwner, source.lineAt(header.syntax.from))
              .slice(0, -1)
          : [];
        const matchesPath =
          owners.length === path.length &&
          owners.every(
            (part, i) =>
              part.kind === path[i].kind && same(path[i].syntax, part.syntax),
          );
        const firstRange = extent(paragraph)!;
        if (
          matchesPath &&
          firstRange.from === header.syntax.from &&
          firstRange.to >= header.title.to
        ) {
          const bodyFrom =
            firstRange.to > header.title.to && paragraphOwner
              ? containers.bodyLine(
                  paragraphOwner,
                  source.lineAt(header.title.to).number + 1,
                ).from
              : firstRange.to;
          const title: PhrasingContent[] = [],
            body: PhrasingContent[] = [];
          let valid = true;
          const logical = (from: number, to: number, leafTo: number) => {
            let value = "";
            while (from < to) {
              const line = source.lineAt(from),
                end = Math.min(line.to, to);
              const chunk = source.sliceString(from, end);
              value +=
                end === line.to && line.to < leafTo
                  ? chunk.replace(/[ \t]+$/, "")
                  : chunk;
              from = end;
              if (from < to) {
                value += "\n";
                from = Math.min(
                  to,
                  containers.bodyLine(paragraphOwner!, line.number + 1).from,
                );
              }
            }
            return decodeString(value);
          };
          for (const child of paragraph.children) {
            const range = extent(child);
            if (!range) {
              valid = false;
              break;
            }
            if (range.to <= header.title.from) continue;
            if (
              range.from >= header.title.from &&
              range.to <= header.title.to
            ) {
              title.push(child);
              continue;
            }
            if (range.from >= bodyFrom) {
              body.push(child);
              continue;
            }
            if (child.type !== "text") {
              valid = false;
              break;
            }
            const cuts = [
              range.from,
              Math.max(range.from, Math.min(range.to, header.title.from)),
              Math.max(range.from, Math.min(range.to, header.title.to)),
              Math.max(range.from, Math.min(range.to, bodyFrom)),
              range.to,
            ];
            const values = cuts
              .slice(0, -1)
              .map((from, i) => logical(from, cuts[i + 1], range.to));
            if (values.join("") !== child.value) {
              valid = false;
              break;
            }
            if (cuts[1] < cuts[2])
              title.push({
                ...child,
                value: values[1],
                position: position({ from: cuts[1], to: cuts[2] }),
              });
            if (cuts[3] < cuts[4])
              body.push({
                ...child,
                value: values[3],
                position: position({ from: cuts[3], to: cuts[4] }),
              });
          }
          // Splitting a raw HTML scope changes the existing inline suppression boundary.
          let titleDepth = 0;
          const scope = (n: Nodes) => {
            if (n.type === "html")
              titleDepth = Math.max(
                0,
                titleDepth + inlineHtmlDepthChange(n.value),
              );
            if ("children" in n) n.children.forEach(scope);
          };
          title.forEach(scope);
          if (titleDepth) valid = false;
          if (valid) {
            const titleParagraph: Paragraph = {
              type: "paragraph",
              position: position(header.title),
              children: title.length
                ? title
                : [{ type: "text", value: header.rawType }],
            };
            const children = [
              titleParagraph,
              ...(body.length
                ? [
                    {
                      ...paragraph,
                      position: position({ from: bodyFrom, to: firstRange.to }),
                      children: body,
                    },
                  ]
                : []),
              ...node.children.slice(1),
            ];
            pending.push({
              quote: node,
              children,
              record: {
                quote: bounds,
                title: header.title,
                descriptor: {
                  id: pending.length,
                  rawType: header.rawType,
                  collapsed: header.fold
                    ? source.sliceString(header.fold.from, header.fold.to) ===
                      "-"
                    : null,
                },
              },
            });
          }
        }
      }
    }
    if ("children" in node)
      for (const child of node.children)
        visit(
          child,
          bounds && (node.type === "blockquote" || node.type === "listItem")
            ? [
                ...path,
                {
                  kind: node.type === "blockquote" ? "quote" : "list",
                  syntax: bounds,
                },
              ]
            : path,
        );
  };
  visit(root, []);
  for (const item of pending) item.quote.children = item.children;
  return pending.map((item) => item.record);
}

export function applyReadingCalloutDisplay(
  root: HastRoot,
  callouts: ReadingCallouts,
): readonly ReadingCalloutDescriptor[] {
  const descriptors: ReadingCalloutDescriptor[] = [];
  const element = (
    tagName: string,
    className: string,
    children: ElementContent[],
  ): Element => ({
    type: "element",
    tagName,
    properties: { className: [className] },
    children,
  });
  const visit = (parent: Parents) => {
    for (let i = 0; i < parent.children.length; i++) {
      const child = parent.children[i];
      if (child.type !== "element") continue;
      visit(child);
      const record =
        child.tagName === "blockquote"
          ? callouts.find((c) => same(extent(child), c.quote))
          : undefined;
      if (!record) continue;
      const title = child.children.find(
        (c) =>
          c.type === "element" &&
          c.tagName === "p" &&
          same(extent(c), record.title),
      );
      if (!title || title.type !== "element") continue;
      const card = element("div", "paraflow-reading-callout", [
        element("div", "paraflow-reading-callout-header", [
          element("span", "paraflow-reading-callout-icon-slot", []),
          element("span", "paraflow-reading-callout-title", title.children),
        ]),
        element(
          "div",
          "paraflow-reading-callout-body",
          child.children.filter((c) => c !== title),
        ),
      ]);
      card.position = child.position;
      card.properties.dataMdCallout = String(record.descriptor.id);
      card.properties.dataMdCalloutKind = calloutAppearance(
        record.descriptor.rawType,
      ).kind;
      parent.children[i] = card;
      descriptors.push(record.descriptor);
    }
  };
  visit(root);
  return descriptors;
}
