import type { Text } from "@codemirror/state";
import type { HtmlContentElement, HtmlContentNode } from "./htmlContent";
import type {
  HtmlTextFormatAction,
  HtmlTextFormatMark,
} from "./htmlTextFormat";

const marks: Readonly<Record<HtmlTextFormatMark, readonly string[]>> = {
  bold: ["strong", "b"],
  italic: ["em", "i"],
  underline: ["u"],
  strikethrough: ["s", "del", "strike"],
  highlight: ["mark"],
  code: ["code"],
  subscript: ["sub"],
  superscript: ["sup"],
};
const ownedProperties = new Set([
  "font-weight",
  "font-style",
  "font-size",
  "color",
  "background-color",
]);
interface Fragment {
  readonly selected: boolean;
  readonly raw: string;
}

// This helper only segments admitted inline syntax. Parsing, admission and
// logical selection reconstruction remain at the plan boundary.
export function formatHtmlTextTree(
  source: Text,
  nodes: readonly HtmlContentNode[],
  from: number,
  to: number,
  action: HtmlTextFormatAction,
): string | null {
  const raw = (node: HtmlContentNode) =>
    source.sliceString(node.syntax.from, node.syntax.to);
  const hasMark = (
    path: readonly HtmlContentElement[],
    mark: HtmlTextFormatMark,
  ) => path.some((node) => marks[mark].includes(node.tag));
  function needsChange(path: readonly HtmlContentElement[]): boolean {
    const inline = path.filter((node) => node.tag !== "p");
    switch (action.kind) {
      case "add-mark":
        return !hasMark(inline, action.mark);
      case "remove-mark":
        return hasMark(inline, action.mark);
      case "reset-inline":
        return inline.some(
          (node) =>
            Object.values(marks).some((tags) => tags.includes(node.tag)) ||
            node.styles.some((style) => ownedProperties.has(style.property)),
        );
      case "remove-style":
        return inline.some((node) =>
          node.styles.some((style) => style.property === action.property),
        );
      case "set-style": {
        const effective = inline
          .flatMap((node) => node.styles)
          .filter((style) => style.property === action.property)
          .at(-1);
        return effective?.value !== action.value;
      }
    }
  }
  let changed = false;
  function inspect(
    children: readonly HtmlContentNode[],
    path: readonly HtmlContentElement[],
  ): void {
    for (const node of children) {
      if (node.syntax.to <= from || node.syntax.from >= to) continue;
      if (node.kind === "text") {
        if (node.value.length && needsChange(path)) changed = true;
      } else inspect(node.children, [...path, node]);
    }
  }
  inspect(nodes, []);
  if (!changed) return null;

  function addWrapper(
    value: string,
    path: readonly HtmlContentElement[],
  ): string {
    if (action.kind === "add-mark" && !hasMark(path, action.mark)) {
      const tag = marks[action.mark][0];
      return `<${tag}>${value}</${tag}>`;
    }
    if (action.kind === "set-style")
      return `<span style="${action.property}: ${action.value}">${value}</span>`;
    return value;
  }
  function wrapper(node: HtmlContentElement): [string, string] {
    let opener = source.sliceString(node.syntax.from, node.body.from),
      closer = source.sliceString(node.body.to, node.syntax.to);
    const styles = node.styles.filter((style) =>
      action.kind === "reset-inline"
        ? !ownedProperties.has(style.property)
        : (action.kind !== "remove-style" && action.kind !== "set-style") ||
          style.property !== action.property,
    );
    if (styles.length !== node.styles.length) {
      const attribute = styles.length
        ? ` style="${styles.map((style) => `${style.property}: ${style.value}`).join("; ")}"`
        : "";
      opener = opener.replace(
        /\s+([^\s=/>]+)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/g,
        (original, name: string) =>
          name.toLowerCase() === "style" ? attribute : original,
      );
    }
    const removeMark =
      action.kind === "reset-inline"
        ? Object.values(marks).some((tags) => tags.includes(node.tag))
        : action.kind === "remove-mark" &&
          marks[action.mark].includes(node.tag);
    if (removeMark) {
      if (!node.attributes.length && !styles.length) return ["", ""];
      opener = opener.replace(/^<[^\s/>]+/, "<span");
      closer = "</span>";
    }
    return [opener, closer];
  }
  function visit(
    node: HtmlContentNode,
    path: readonly HtmlContentElement[],
  ): Fragment[] {
    if (node.syntax.to <= from || node.syntax.from >= to)
      return [{ selected: false, raw: raw(node) }];
    if (node.kind === "text") {
      const left = Math.max(node.syntax.from, from),
        right = Math.min(node.syntax.to, to);
      const result: Fragment[] = [];
      if (node.syntax.from < left)
        result.push({
          selected: false,
          raw: source.sliceString(node.syntax.from, left),
        });
      const value = source.sliceString(left, right);
      result.push({
        selected: true,
        raw: path.some((parent) => parent.tag === "code")
          ? value
          : addWrapper(value, path),
      });
      if (right < node.syntax.to)
        result.push({
          selected: false,
          raw: source.sliceString(right, node.syntax.to),
        });
      return result;
    }
    if (node.tag === "br" || !node.children.length)
      return [{ selected: false, raw: raw(node) }];
    const children = node.children.flatMap((child) =>
      visit(child, [...path, node]),
    );
    if (node.tag === "p")
      return [
        {
          selected: false,
          raw:
            source.sliceString(node.syntax.from, node.body.from) +
            children.map((child) => child.raw).join("") +
            source.sliceString(node.body.to, node.syntax.to),
        },
      ];
    const groups: Fragment[] = [];
    for (const child of children) {
      const last = groups.at(-1);
      if (last?.selected === child.selected)
        groups[groups.length - 1] = {
          selected: child.selected,
          raw: last.raw + child.raw,
        };
      else groups.push(child);
    }
    return groups.map((group) => {
      const [opener, closer] = group.selected
        ? wrapper(node)
        : [
            source.sliceString(node.syntax.from, node.body.from),
            source.sliceString(node.body.to, node.syntax.to),
          ];
      const value = opener + group.raw + closer;
      return {
        selected: group.selected,
        raw:
          group.selected && node.tag === "code"
            ? addWrapper(value, [...path, node])
            : value,
      };
    });
  }
  return nodes
    .flatMap((node) => visit(node, []))
    .map((fragment) => fragment.raw)
    .join("");
}
