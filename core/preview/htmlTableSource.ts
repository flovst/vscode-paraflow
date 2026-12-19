import type { Text } from "@codemirror/state";
import type { Tree } from "@lezer/common";
import type { Html, Nodes, Root as MdastRoot, RootContent } from "mdast";
import {
  admitHtmlTableContent,
  type HtmlTableContent,
} from "../editor/features/table/htmlContent";
import { buildHtmlTableGrid } from "../editor/features/table/htmlGrid";
import { findHtmlTableOwners } from "../editor/features/table/htmlOwner";
import type { HtmlTableSource } from "../editor/features/table/htmlSource";
import type { TableRange } from "../editor/features/table/sourceModel";
import { READING_EXTERNAL_SOURCE } from "./codeBlockSource";
import type { ResourceContext } from "./resourceResolver";

interface Partition {
  from: number;
  to: number;
  owners: HtmlTableSource[];
  blocks: RootContent[];
  fallback: boolean;
}

function range(node: Nodes): TableRange {
  return { from: node.position!.start.offset!, to: node.position!.end.offset! };
}

export function applyReadingHtmlTables(
  root: MdastRoot,
  source: Text,
  tree: Tree,
  resources: ResourceContext,
): {
  contents: readonly HtmlTableContent[];
  placeholders: ReadonlyMap<Html, number>;
} {
  const contents: HtmlTableContent[] = [];
  const placeholders = new Map<Html, number>();
  const all = findHtmlTableOwners(source, tree);
  const nested = new Map(
    all
      .filter((owner) => owner.continuationPrefix)
      .map((owner) => [owner.syntax.from, owner]),
  );
  const owners = all.filter((owner) => !owner.continuationPrefix);
  if (nested.size) {
    const visit = (node: Nodes): void => {
      if (node.type === "html") {
        const { from, to } = range(node);
        const owner = nested.get(from);
        if (owner?.syntax.to !== to) return;
        const built = buildHtmlTableGrid(owner);
        if (built.kind !== "grid") return;
        const admitted = admitHtmlTableContent(built.grid, resources);
        if (admitted.kind !== "table") return;
        placeholders.set(node, contents.length);
        contents.push(admitted.content);
        return;
      }
      if ("children" in node) for (const child of node.children) visit(child);
    };
    visit(root);
  }
  if (!owners.length) return { contents, placeholders };

  // Record reference facts before consuming any node, including nested definitions.
  const remaining = new Map<string, number>();
  const facts = new Map<
    RootContent,
    { definitions: string[]; references: Set<string> }
  >();
  for (const block of root.children) {
    const definitions: string[] = [],
      references = new Set<string>();
    const visit = (node: Nodes): void => {
      if (node.type === "definition") {
        definitions.push(node.identifier);
        remaining.set(
          node.identifier,
          (remaining.get(node.identifier) ?? 0) + 1,
        );
      } else if (
        node.type === "linkReference" ||
        node.type === "imageReference"
      )
        references.add(node.identifier);
      if ("children" in node) for (const child of node.children) visit(child);
    };
    visit(block);
    facts.set(block, { definitions, references });
  }

  // HTML roots can be split. Non-HTML roots couple every intersecting owner
  // into one complete source partition whenever the original bounds differ.
  const blocks = root.children.filter((node) => node.type !== "html");
  const partitions: Partition[] = [];
  let ownerIndex = 0,
    blockIndex = 0;
  while (ownerIndex < owners.length || blockIndex < blocks.length) {
    const owner = owners[ownerIndex],
      block = blocks[blockIndex];
    const takeOwner =
      owner && (!block || owner.syntax.from <= range(block).from);
    const next = takeOwner ? owner.syntax : range(block);
    let part = partitions.at(-1);
    if (!part || next.from >= part.to) {
      part = { ...next, owners: [], blocks: [], fallback: false };
      partitions.push(part);
    } else part.to = Math.max(part.to, next.to);
    if (takeOwner) {
      part.owners.push(owner);
      ownerIndex++;
    } else {
      part.blocks.push(block);
      blockIndex++;
    }
  }
  for (const part of partitions)
    if (part.owners.length)
      part.fallback =
        part.owners.length !== 1 ||
        part.from !== part.owners[0].syntax.from ||
        part.to !== part.owners[0].syntax.to;

  const dependents = new Map<string, Set<Partition>>();
  for (const part of partitions) {
    if (part.owners.length) continue;
    for (const block of part.blocks)
      for (const key of facts.get(block)!.references) {
        let users = dependents.get(key);
        if (!users) dependents.set(key, (users = new Set()));
        users.add(part);
      }
  }
  const lost: string[] = [];
  const consumeDefinitions = (part: Partition): void => {
    for (const block of part.blocks)
      for (const key of facts.get(block)!.definitions) {
        const count = remaining.get(key)! - 1;
        remaining.set(key, count);
        if (!count) lost.push(key);
      }
  };
  for (const part of partitions)
    if (part.owners.length) consumeDefinitions(part);
  // A source root can consume more definitions. Process each lost key and
  // dependent partition once; an external duplicate keeps the key alive.
  for (let i = 0; i < lost.length; i++)
    for (const part of dependents.get(lost[i]) ?? []) {
      if (part.fallback) continue;
      part.fallback = true;
      consumeDefinitions(part);
    }

  const point = (offset: number) => {
    const line = source.lineAt(offset);
    return { line: line.number, column: offset - line.from + 1, offset };
  };
  const position = ({ from, to }: TableRange) => ({
    start: point(from),
    end: point(to),
  });
  const external = (part: TableRange): RootContent => ({
    type: "paragraph",
    children: [],
    position: position(part),
    data: {
      hName: "div",
      hProperties: { className: [READING_EXTERNAL_SOURCE] },
      hChildren: [
        { type: "text", value: source.sliceString(part.from, part.to) },
      ],
    },
  });
  const consumed = partitions.filter(
    (part) => part.owners.length || part.fallback,
  );
  const replacements = consumed.map((part): RootContent => {
    if (!part.fallback) {
      const built = buildHtmlTableGrid(part.owners[0]);
      if (built.kind === "grid") {
        const admitted = admitHtmlTableContent(built.grid, resources);
        if (admitted.kind === "table") {
          const placeholder: Html = {
            type: "html",
            value: "",
            position: position(part),
          };
          placeholders.set(placeholder, contents.length);
          contents.push(admitted.content);
          return placeholder;
        }
      }
    }
    return external(part);
  });

  const outside: RootContent[] = [];
  let consumedIndex = 0;
  const fragment = (from: number, to: number): Html => ({
    type: "html",
    value: source.sliceString(from, to),
    position: position({ from, to }),
  });
  for (const block of root.children) {
    const extent = range(block);
    while (
      consumedIndex < consumed.length &&
      consumed[consumedIndex].to <= extent.from
    )
      consumedIndex++;
    const first = consumed[consumedIndex];
    if (!first || first.from >= extent.to) {
      outside.push(block);
      continue;
    }
    if (block.type !== "html") continue;
    let from = extent.from;
    for (
      let i = consumedIndex;
      i < consumed.length && consumed[i].from < extent.to;
      i++
    ) {
      const part = consumed[i];
      if (from < part.from) outside.push(fragment(from, part.from));
      from = Math.max(from, part.to);
    }
    if (from < extent.to) outside.push(fragment(from, extent.to));
  }
  const result: RootContent[] = [];
  let outsideIndex = 0,
    replacementIndex = 0;
  while (
    outsideIndex < outside.length ||
    replacementIndex < replacements.length
  ) {
    if (
      replacementIndex === replacements.length ||
      (outsideIndex < outside.length &&
        range(outside[outsideIndex]).from <
          range(replacements[replacementIndex]).from)
    )
      result.push(outside[outsideIndex++]);
    else result.push(replacements[replacementIndex++]);
  }
  root.children = result;
  return { contents, placeholders };
}
