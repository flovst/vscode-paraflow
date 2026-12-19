import type { Text } from "@codemirror/state";
import type { Element } from "hast";
import type { Html, Nodes, Parent } from "mdast";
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
    properties: node.tag === "details" && node.open ? { open: true } : {},
    children: node.children.map((child) =>
      child.kind === "text"
        ? { type: "text", value: child.value }
        : toHast(child, source),
    ),
    position: { start: point(node.from), end: point(node.to) },
  };
}

export function applyReadingHtml(
  root: Parent,
  document: Text,
  source: HtmlSourceModel,
  hasOtherOwner: (node: Html) => boolean,
  renderBlocks: boolean,
): ReadonlyMap<Nodes, Element[]> {
  const ranges = new Map(source.inline.map((node) => [node.from, node]));
  const output = new Map<Nodes, Element[]>();
  const visit = (parent: Parent): void => {
    for (let index = 0; index < parent.children.length; index += 1) {
      const child = parent.children[index];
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
