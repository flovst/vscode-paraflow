import type { Text } from "@codemirror/state";
import GithubSlugger, { slug } from "github-slugger";
import type { Nodes } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { documentFrontmatter, type MarkdownTree } from "../markdownContext";
import type { EditorOutlineHeading } from "../outline";

const headingParser = unified().use(remarkParse).use(remarkGfm).freeze();
const headingName = /^(ATX|Setext)Heading([1-6])$/;
const blockSuffix = /(?:^|[ \t])\^([A-Za-z0-9-]+)[ \t]*$/;

export function findBlockAnchor(paragraphTail: string) {
  const match = blockSuffix.exec(paragraphTail);
  return match && ([match[1], match.index] as const);
}

function headingPlainText(node: Nodes): string {
  if (node.type === "html") return "";
  if ("value" in node) return node.value;
  if ("alt" in node) return node.alt ?? "";
  return "children" in node ? node.children.map(headingPlainText).join("") : "";
}

function headingLabel(doc: Text, kind: string, from: number, to: number) {
  const source =
    kind === "ATX"
      ? doc.sliceString(from, doc.lineAt(from).to)
      : doc.sliceString(from, doc.lineAt(to).from).trimEnd();
  return headingPlainText(headingParser.parse(source)).trim();
}

export function listMarkdownHeadings(
  doc: Text,
  tree: MarkdownTree,
): readonly EditorOutlineHeading[] {
  const frontmatter = documentFrontmatter(doc);
  const headings: EditorOutlineHeading[] = [];
  tree.iterate({
    enter(node) {
      const match = headingName.exec(node.name);
      if (!match || (frontmatter && node.from < frontmatter.to)) return;
      const label = headingLabel(doc, match[1], node.from, node.to);
      if (label)
        headings.push({
          level: Number(match[2]),
          label,
          position: node.from,
          ...(node.node.parent?.name !== "Document" && { movable: false }),
        });
    },
  });
  return headings;
}

export function parseMarkdownFragment(fragment: string) {
  return fragment.startsWith("^")
    ? { block: true, name: fragment.slice(1) }
    : { block: false, name: slug(fragment) };
}

export function findMarkdownFragment(
  doc: Text,
  tree: MarkdownTree,
  fragment: string,
): number | undefined {
  const { block, name } = parseMarkdownFragment(fragment);
  if (!name) return undefined;
  const slugs = new GithubSlugger();
  let match: number | undefined;
  tree.iterate({
    enter(node) {
      if (match !== undefined) return false;
      if (block && node.name === "Paragraph") {
        const tail = doc.lineAt(node.to);
        const anchor = findBlockAnchor(
          doc.sliceString(Math.max(node.from, tail.from), node.to),
        );
        if (anchor?.[0] === name) match = node.from;
      } else if (!block) {
        const heading = headingName.exec(node.name);
        if (
          heading &&
          slugs.slug(headingLabel(doc, heading[1], node.from, node.to)) === name
        ) {
          match = node.from;
        }
      }
    },
  });
  return match;
}
