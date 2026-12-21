import type { Text } from "@codemirror/state";
import type { Element } from "hast";
import type { Blockquote, Html, Nodes, Parent, Root } from "mdast";
import type {
  HtmlSourceElement,
  HtmlSourceModel,
} from "../markdown/htmlSource";

function toHast(node: HtmlSourceElement, source: Text): Element {
  const point = (offset: number) => {
    const line = source.lineAt(offset);
    return { line: line.number, column: offset - line.from + 1, offset };
  };
  return {
    type: "element",
    tagName: node.tag,
    properties: node.tag === "video" ? { src: node.videoSrc }
      : node.tag === "details" && node.open ? { open: true } : {},
    children: node.children.map((child) =>
      child.kind === "text"
        ? { type: "text", value: child.value }
        : toHast(child, source),
    ),
    position: { start: point(node.from), end: point(node.to) },
  };
}

export function applyReadingHtml(
  root: Root,
  document: Text,
  source: HtmlSourceModel,
  hasOtherOwner: (node: Html) => boolean,
  renderBlocks: boolean,
): ReadonlyMap<Nodes, Element[]> {
  const ranges = new Map(source.inline.map((node) => [node.from, node]));
  const output = new Map<Nodes, Element[]>();
  const standalone = new Map(source.blocks
    .filter(block => block.markdownFrom !== undefined || block.tag === "video")
    .map(block => [block.from, block]));
  if (standalone.size) {
    const stack: { block: HtmlSourceElement; index: number }[] = [];
    const children: Root["children"] = [];
    for (const child of root.children) {
      const start = child.position?.start.offset;
      const end = child.position?.end.offset;
      const block = start === undefined ? undefined : standalone.get(start);
      if (block?.markdownFrom !== undefined && child.type === "html" && end === block.markdownFrom) {
        stack.push({ block, index: children.length });
      }
      const active = stack.at(-1);
      const section = active && child.type === "html" && start === active.block.closing.from ? active.block : undefined;
      const owner = section ?? (block?.tag === "video" && end === block.to ? block : undefined);
      if (!owner) {
        children.push(child);
        continue;
      }
      const content = section ? children.splice(stack.pop()!.index) : [];
      const position = { start: (content[0] ?? child).position!.start, end: child.position!.end };
      const placeholder: Html = { type: "html", value: "", position };
      if (!renderBlocks) {
        output.set(placeholder, [{
          type: "element", tagName: "pre", properties: {}, position,
          children: [{ type: "text", value: document.sliceString(owner.from, owner.to) }],
        }]);
      } else if (section) {
        // Keep the existing Markdown nodes, including code, links and source anchors.
        const summary = content[0];
        output.set(summary, toHast(section, document).children as Element[]);
        children.push({
          type: "blockquote", position,
          data: { hName: "details", hProperties: section.open ? { open: true } : {} },
          children: content as Blockquote["children"],
        });
        continue;
      } else {
        output.set(placeholder, [toHast(owner, document)]);
      }
      children.push(placeholder);
    }
    root.children = children;
  }
  const visit = (parent: Parent): void => {
    for (let index = 0; index < parent.children.length; index += 1) {
      const child = parent.children[index];
      if (output.has(child)) continue;
      const start = child.position?.start.offset;
      const range = start === undefined ? undefined : ranges.get(start);
      if (child.type === "html" && range && !hasOtherOwner(child)) {
        let end = index;
        while (
          end < parent.children.length &&
          (parent.children[end].position?.end.offset ?? Infinity) < range.to
        )
          end += 1;
        const last = parent.children[end];
        if (last?.position?.end.offset === range.to) {
          child.position!.end = last.position.end;
          parent.children.splice(index + 1, end - index);
          output.set(child, [toHast(range, document)]);
          continue;
        }
      }
      if (
        child.type === "html" &&
        start !== undefined &&
        !hasOtherOwner(child)
      ) {
        let end = index;
        let through = child.position!.end.offset!;
        const elements: Element[] = [];
        for (const block of source.blocks) {
          if (block.from < start) continue;
          if (block.from >= through) break;
          if (standalone.has(block.from)) continue;
          while (through < block.to) {
            const next = parent.children[end + 1];
            if (
              next?.type !== "html" ||
              hasOtherOwner(next) ||
              next.position?.end.offset === undefined
            )
              break;
            end += 1;
            through = next.position.end.offset;
          }
          if (block.to <= through) {
            const element = toHast(block, document);
            elements.push(
              renderBlocks
                ? element
                : {
                    ...element,
                    tagName: "pre",
                    properties: {},
                    children: [
                      {
                        type: "text",
                        value: document.sliceString(block.from, block.to),
                      },
                    ],
                  },
            );
          }
        }
        if (elements.length) {
          child.position!.end = parent.children[end].position!.end;
          parent.children.splice(index + 1, end - index);
          output.set(child, elements);
          continue;
        }
      }
      if ("children" in child) visit(child);
    }
  };
  if (ranges.size || source.blocks.length) visit(root);
  return output;
}
