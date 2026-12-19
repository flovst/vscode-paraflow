import type { Element, ElementContent } from "hast";
import { htmlTableContentToHast } from "../../../preview/htmlTableDisplay";
import type { HtmlTableContent } from "./htmlContent";

export function createHtmlTableFormatPreview(
  document: Document,
  content: HtmlTableContent,
  options: { title: string; className: string } = {
    title: "Format preview",
    className: "paraflow-html-format-preview",
  },
): HTMLElement {
  const dom = document.createElement("div");
  dom.className = options.className;
  dom.contentEditable = "false";
  const title = document.createElement("p");
  title.textContent = options.title;
  // The shared display projection contains only admitted elements and attributes.
  function node(value: Element | ElementContent): Node {
    if (value.type === "text") return document.createTextNode(value.value);
    if (value.type !== "element")
      throw Error("Invalid HTML table display node");
    const element = document.createElement(value.tagName);
    for (const [property, propertyValue] of Object.entries(value.properties)) {
      if (property === "dataMdTarget" || property === "href") continue;
      element.setAttribute(property.toLowerCase(), String(propertyValue));
    }
    for (const child of value.children) element.append(node(child));
    return element;
  }
  dom.append(title, node(htmlTableContentToHast(content, () => "")));
  return dom;
}
