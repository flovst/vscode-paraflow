import type { Element, Properties, Text } from "hast";
import type {
  HtmlContentAttribute,
  HtmlContentNode,
  HtmlContentStyle,
  HtmlTableContent,
} from "../editor/features/table/htmlContent";
import type { MarkdownTarget } from "./resourceResolver";

const attributeProperties: Readonly<Record<string, string>> = {
  title: "title",
  lang: "lang",
  dir: "dir",
  scope: "scope",
  abbr: "abbr",
};

function properties(
  attributes: readonly HtmlContentAttribute[],
  styles: readonly HtmlContentStyle[],
): Properties {
  const result: Properties = {};
  for (const { name, value } of attributes) {
    if (name !== "href") result[attributeProperties[name]] = value;
  }
  if (styles.length)
    result.style = styles
      .map(({ property, value }) => `${property}:${value}`)
      .join(";");
  return result;
}

export function htmlTableContentToHast(
  content: HtmlTableContent,
  registerTarget: (
    target: Exclude<MarkdownTarget, { kind: "blocked" }>,
  ) => string,
): Element {
  function nodeToHast(node: HtmlContentNode): Element | Text {
    if (node.kind === "text") return { type: "text", value: node.value };
    const display = properties(node.attributes, node.styles);
    if (node.target) display.dataMdTarget = registerTarget(node.target);
    return {
      type: "element",
      tagName: node.tag,
      properties: display,
      children: node.children.map(nodeToHast),
    };
  }
  return {
    type: "element",
    tagName: "table",
    properties: properties(content.attributes, content.styles),
    children: content.groups.flatMap((group) => {
      const rows: Element[] = group.rows.map((row) => ({
        type: "element",
        tagName: "tr",
        properties: properties(row.attributes, row.styles),
        children: row.cells.map((cell) => ({
          type: "element",
          tagName: cell.cell.role,
          properties: {
            ...properties(cell.attributes, cell.styles),
            rowSpan: cell.cell.rowSpan,
            colSpan: cell.cell.columnSpan,
          },
          children: cell.children.map(nodeToHast),
        })),
      }));
      return group.group.kind === "implicit-body"
        ? rows
        : [
            {
              type: "element",
              tagName: group.group.kind,
              properties: properties(group.attributes, group.styles),
              children: rows,
            },
          ];
    }),
  };
}
