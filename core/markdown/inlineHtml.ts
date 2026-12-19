export interface SyntaxNodeLike {
  readonly name: string;
  readonly from: number;
  readonly to: number;
  readonly firstChild: SyntaxNodeLike | null;
  readonly nextSibling: SyntaxNodeLike | null;
}

const inlineVoidHtmlTags = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

function nestedNodes(
  node: SyntaxNodeLike,
  names: ReadonlySet<string>,
): SyntaxNodeLike[] {
  const nodes: SyntaxNodeLike[] = [];
  const visit = (parent: SyntaxNodeLike): void => {
    for (
      let child = parent.firstChild;
      child !== null;
      child = child.nextSibling
    ) {
      if (names.has(child.name)) nodes.push(child);
      visit(child);
    }
  };
  visit(node);
  return nodes;
}

interface HtmlTag {
  readonly name: string;
  readonly closing: boolean;
  readonly standalone: boolean;
}

function htmlTag(source: string, node: SyntaxNodeLike): HtmlTag | undefined {
  const value = source.slice(node.from, node.to).trim();
  const closing = /^<\s*\/\s*([A-Za-z][\w:-]*)\b/.exec(value);
  if (closing) {
    return {
      name: closing[1]!.toLowerCase(),
      closing: true,
      standalone: false,
    };
  }
  const opening = /^<\s*([A-Za-z][\w:-]*)\b/.exec(value);
  if (!opening) return undefined;
  const name = opening[1]!.toLowerCase();
  return {
    name,
    closing: false,
    standalone: /\/\s*>$/.test(value) || inlineVoidHtmlTags.has(name),
  };
}

export function inlineHtmlElementRanges(
  tree: SyntaxNodeLike,
  source: string,
): { from: number; to: number }[] {
  const ranges: { from: number; to: number }[] = [];
  if (!source.includes("<")) return ranges;
  const visit = (node: SyntaxNodeLike): void => {
    if (
      node.name === "Paragraph" ||
      node.name === "TableCell" ||
      /^(?:ATX|Setext)Heading[1-6]$/.test(node.name)
    ) {
      if (!source.slice(node.from, node.to).includes("<")) return;
      const stack: Array<{ name: string; from: number }> = [];
      for (const tagNode of nestedNodes(node, new Set(["HTMLTag"]))) {
        const tag = htmlTag(source, tagNode);
        if (!tag || tag.standalone) continue;
        if (!tag.closing) {
          stack.push({ name: tag.name, from: tagNode.from });
          continue;
        }
        const opening = stack.findLastIndex(({ name }) => name === tag.name);
        if (opening === -1) continue;
        ranges.push({ from: stack[opening]!.from, to: tagNode.to });
        stack.splice(opening);
      }
      for (const opening of stack) {
        ranges.push({ from: opening.from, to: node.to });
      }
      return;
    }
    for (
      let child = node.firstChild;
      child !== null;
      child = child.nextSibling
    ) {
      visit(child);
    }
  };
  visit(tree);
  return ranges;
}
