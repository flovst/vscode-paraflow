import type { Element } from "hast";
import type {
  Blockquote,
  Code,
  ListItem,
  Nodes,
  PhrasingContent,
  Root,
  RootContent,
  Table,
  TableRow,
} from "mdast";
import type { State } from "mdast-util-to-hast";
import { decodeString } from "micromark-util-decode-string";
import { createContainerSource } from "../editor/containerSource";
import type { MarkdownNode } from "../editor/markdownContext";
import type { ReadingCodeSource } from "../editor/features/codeBlock/model";
import { codeBodyText } from "../editor/features/codeBlock/sourceModel";
import { mathBodyText } from "../markdown/mathSource";

declare module "mdast" {
  interface CodeData {
    readingCodeBlock?: number;
  }
}
export const READING_EXTERNAL_SOURCE = "paraflow-reading-external-source";

function children(node: MarkdownNode): MarkdownNode[] {
  const result: MarkdownNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling)
    result.push(child);
  return result;
}
function offsets(node: Nodes) {
  return { from: node.position!.start.offset!, to: node.position!.end.offset! };
}
function overlaps(
  a: { from: number; to: number },
  b: { from: number; to: number },
) {
  return a.from < b.to && b.from < a.to;
}
function typeFor(node: MarkdownNode): Nodes["type"] | null {
  if (/^(?:ATX|Setext)Heading/.test(node.name)) return "heading";
  return (
    (
      {
        Blockquote: "blockquote",
        BulletList: "list",
        OrderedList: "list",
        ListItem: "listItem",
        Paragraph: "paragraph",
        FencedCode: "code",
        CodeBlock: "code",
        HorizontalRule: "thematicBreak",
        HTMLBlock: "html",
        CommentBlock: "html",
        ProcessingInstructionBlock: "html",
        LinkReference: "definition",
        Table: "table",
        TableHeader: "tableRow",
        TableRow: "tableRow",
        TableCell: "tableCell",
        MathBlock: "math",
        FootnoteDefinition: "footnoteDefinition",
      } as Record<string, Nodes["type"]>
    )[node.name] ?? null
  );
}

function footnoteKey(value: string): string {
  return value
    .replace(/[\t\n\r ]+/g, " ")
    .replace(/^ | $/g, "")
    .toLowerCase()
    .toUpperCase()
    .toLowerCase();
}

function admittedFootnote(value: string): string | null {
  if (value.length === 0 || value.length > 999) return null;
  for (let index = 0; index < value.length; index++) {
    const character = value[index];
    if (character === "\\") {
      if (index + 1 === value.length) return null;
      if (/[[\]\\]/.test(value[index + 1])) index++;
    } else if (/[[\]\t\r\n ]/.test(character)) return null;
  }
  return footnoteKey(value);
}

function admittedReferenceLabel(value: string): boolean {
  if (value.length === 0 || value.length > 999) return false;
  for (let index = 0; index < value.length; index++) {
    const character = value[index];
    if (character === "\\") {
      if (index + 1 === value.length) return false;
      if (/[[\]\\]/.test(value[index + 1])) index++;
    } else if (/[[\]]/.test(character)) return false;
  }
  return true;
}

function footnoteCall(label: string, image: boolean): string | null {
  // Image fallback admits padding around the whole label, before removing ^.
  if (image) {
    const key = footnoteKey(label);
    return key.startsWith("^") ? key.slice(1) : null;
  }
  return label.startsWith("^") ? admittedFootnote(label.slice(1)) : null;
}

/** Reconcile code and math ownership in one closure over both root partitions. */
export function applyReadingCodeSource(
  root: Root,
  reading: ReadingCodeSource,
): void {
  const { model, tree, excluded } = reading;
  const source = model.source;
  const containers = createContainerSource(source, tree);
  const original = new Map<string, Nodes>();
  const codes: Array<{
    node: Code;
    path: readonly { kind: string; from: number; to: number }[];
  }> = [];
  const formulas: Array<{
    node: Extract<Nodes, { type: "math" | "inlineMath" }>;
    path: readonly { kind: string; from: number; to: number }[];
  }> = [];
  const index = (
    node: Nodes,
    path: readonly { kind: string; from: number; to: number }[] = [],
  ): void => {
    // GFM autolink expansion can supply generated children without source ranges.
    if (
      node.position?.start.offset === undefined ||
      node.position.end.offset === undefined
    )
      return;
    const range = offsets(node);
    original.set(`${node.type}:${range.from}:${range.to}`, node);
    if (node.type === "code") codes.push({ node, path });
    if (node.type === "math" || node.type === "inlineMath")
      formulas.push({ node, path });
    if ("children" in node) {
      const next =
        node.type === "blockquote" || node.type === "listItem"
          ? [
              ...path,
              { kind: node.type === "blockquote" ? "quote" : "list", ...range },
            ]
          : path;
      for (const child of node.children) index(child, next);
    }
  };
  index(root);
  const point = (offset: number) => {
    const line = source.lineAt(offset);
    return { line: line.number, column: offset - line.from + 1, offset };
  };
  const position = (node: { from: number; to: number }) => ({
    start: point(node.from),
    end: point(node.to),
  });
  const canonical = (block: number): Code => {
    const code = model.blocks[block];
    return {
      type: "code",
      lang: code.language
        ? source.sliceString(code.language.from, code.language.to)
        : null,
      meta: null,
      value: codeBodyText(model, block),
      position: position(code.syntax),
      data: { readingCodeBlock: block },
    };
  };
  const conflicts: Array<{ from: number; to: number }> = [];
  const mathConflicts: Array<{ from: number; to: number }> = [];
  const math = reading.math.expressions.map((expression, index) => ({
    ...expression.syntax,
    display: expression.display,
    index,
  }));
  const canonicalMath = (index: number) => {
    const expression = reading.math.expressions[index];
    const value = mathBodyText(reading.math, index);
    return expression.display
      ? {
          type: "math" as const,
          value,
          meta: null,
          position: position(expression.syntax),
        }
      : {
          type: "inlineMath" as const,
          value,
          position: position(expression.syntax),
        };
  };
  const matchedMath = new Set<Nodes>();
  math.forEach((expression) => {
    const matching = formulas.filter(({ node }) =>
      overlaps(expression, offsets(node)),
    );
    const match = matching[0];
    const scope = tree.resolveInner(expression.from, 1);
    const path = containers.ancestors(scope, source.lineAt(expression.from));
    if (
      matching.length === 1 &&
      offsets(match.node).from === expression.from &&
      offsets(match.node).to === expression.to &&
      path.length === match.path.length &&
      path.every(
        (owner, i) =>
          owner.kind === match.path[i].kind &&
          owner.syntax.from === match.path[i].from &&
          owner.syntax.to === match.path[i].to,
      ) &&
      math.filter((part) => overlaps(part, offsets(match.node))).length === 1
    ) {
      delete match.node.data;
      Object.assign(match.node, canonicalMath(expression.index));
      matchedMath.add(match.node);
    } else mathConflicts.push(expression);
  });
  for (const { node } of formulas)
    if (!matchedMath.has(node)) mathConflicts.push(offsets(node));
  conflicts.push(...mathConflicts);
  const unmanaged: MarkdownNode[] = [];
  const findUnmanaged = (node: MarkdownNode): void => {
    if (
      (node.name === "CodeBlock" || node.name === "FencedCode") &&
      !model.blocks.some(
        (block) =>
          block.syntax.from === node.from && block.syntax.to === node.to,
      )
    )
      unmanaged.push(node);
    for (const child of children(node)) findUnmanaged(child);
  };
  findUnmanaged(tree.topNode);
  const opaque = unmanaged
    .filter((node) => !excluded.some((owner) => overlaps(owner, node)))
    .map((context) => {
      let node = context;
      while (
        node.parent &&
        node.parent.name !== "Document" &&
        !model.blocks.some((block) => overlaps(block.syntax, node.parent!))
      )
        node = node.parent;
      return { node, context };
    });
  model.blocks.forEach((block, blockIndex) => {
    const matching = codes.filter(({ node }) =>
      overlaps(block.syntax, offsets(node)),
    );
    const match = matching[0];
    const line = source.lineAt(block.opening?.mark.from ?? block.syntax.from);
    const path = model.containerLine(blockIndex, line.number);
    const sameOwner =
      match &&
      path.length === match.path.length &&
      path.every(
        (owner, i) =>
          owner.kind === match.path[i].kind &&
          owner.syntax.from === match.path[i].from &&
          owner.syntax.to === match.path[i].to,
      );
    const exactExtent =
      match &&
      source.lineAt(offsets(match.node).from).from === line.from &&
      source.lineAt(offsets(match.node).to).to ===
        source.lineAt(block.syntax.to).to;
    if (
      matching.length === 1 &&
      sameOwner &&
      exactExtent &&
      model.blocks.filter((candidate) =>
        overlaps(candidate.syntax, offsets(match.node)),
      ).length === 1
    ) {
      Object.assign(match.node, canonical(blockIndex));
    } else {
      conflicts.push(block.syntax);
    }
  });
  for (const { node } of codes) {
    const range = offsets(node);
    if (
      !model.blocks.some((block) => overlaps(block.syntax, range)) &&
      !unmanaged.some((block) => overlaps(block, range)) &&
      !excluded.some((owner) => overlaps(owner, range))
    )
      conflicts.push(range);
  }
  if (conflicts.length === 0) return;

  // Closing over both root partitions keeps every affected owner complete.
  const cmRoots = children(tree.topNode);
  const runs: Array<{ from: number; to: number }> = [];
  const includeRun = (conflict: { from: number; to: number }): void => {
    let range = { from: conflict.from, to: conflict.to };
    let changed = true;
    while (changed) {
      changed = false;
      for (const candidate of [...cmRoots, ...root.children.map(offsets)]) {
        if (!overlaps(range, candidate)) continue;
        if (candidate.from < range.from || candidate.to > range.to) {
          range = {
            from: Math.min(range.from, candidate.from),
            to: Math.max(range.to, candidate.to),
          };
          changed = true;
        }
      }
    }
    const previous = runs.find((run) => overlaps(run, range));
    if (previous) {
      previous.from = Math.min(previous.from, range.from);
      previous.to = Math.max(previous.to, range.to);
    } else runs.push(range);
  };
  for (const conflict of conflicts) includeRun(conflict);
  const footnoteOwner = (node: MarkdownNode): MarkdownNode | null => {
    for (let parent = node.parent; parent; parent = parent.parent)
      if (parent.name === "FootnoteDefinition") return parent;
    return null;
  };
  const raw = (from: number, to: number, node: MarkdownNode): string => {
    let result = "";
    let cursor = from;
    const footnote = footnoteOwner(node);
    while (cursor < to) {
      const line = source.lineAt(cursor);
      let start = cursor;
      const prefix = containers
        .ancestors(node, line)
        .findLast((part) => part.prefix)?.prefix;
      if (prefix) start = Math.max(start, prefix.to);
      if (footnote && line.number > source.lineAt(footnote.from).number) {
        const body = containers.bodyLine(footnote, line.number, 4);
        if (body.from >= start) {
          start = body.from;
          result += " ".repeat(body.partialTab?.residualColumns ?? 0);
        }
      }
      const end = Math.min(to, line.to);
      if (start < end) result += source.sliceString(start, end);
      if (line.to < to) result += "\n";
      cursor = line.to + 1;
    }
    return result;
  };
  const identifier = (value: string) =>
    value.trim().replace(/\s+/g, " ").toLowerCase();
  const destination = (node: MarkdownNode): string => {
    const value = source.sliceString(node.from, node.to);
    return decodeString(value.startsWith("<") ? value.slice(1, -1) : value);
  };
  const definitions = new Set<string>();
  const footnotes = new Set<string>();
  for (const node of original.values())
    if (node.type === "definition") definitions.add(node.identifier);
    else if (node.type === "footnoteDefinition") footnotes.add(node.identifier);
  const originalDefinitions = new Set(definitions);
  const originalFootnotes = new Set(footnotes);
  const footnoteLabel = (node: MarkdownNode) => {
    const header = source.sliceString(node.from, source.lineAt(node.from).to);
    return header.slice(2, header.indexOf("]"));
  };
  const footnoteIdentifier = (node: MarkdownNode) =>
    admittedFootnote(footnoteLabel(node));
  const footnoteHeaderEnd = (node: MarkdownNode) => {
    const header = source.sliceString(node.from, source.lineAt(node.from).to);
    return node.from + /^\[\^[^\]\r\n]+\]:[ \t]*/.exec(header)![0].length;
  };
  const ordinaryFootnoteDefinitions = new Map<
    number,
    Extract<RootContent, { type: "definition" }>
  >();
  const ordinaryFootnoteDefinition = (node: MarkdownNode) => {
    const paragraph = node.getChild("Paragraph");
    const url = paragraph?.getChild("URL");
    const line = source.lineAt(node.from);
    const label = `^${footnoteLabel(node)}`;
    if (
      !url ||
      url.from !== footnoteHeaderEnd(node) ||
      url.to > line.to ||
      !/^[ \t]*$/.test(source.sliceString(url.to, line.to)) ||
      !admittedReferenceLabel(label)
    )
      return null;
    return {
      type: "definition" as const,
      identifier: identifier(label),
      label,
      url: destination(url),
      title: null,
      position: position({ from: node.from, to: line.to }),
    };
  };
  const cmDefinitions = (node: MarkdownNode): void => {
    if (node.name === "LinkReference") {
      const label = node.getChild("LinkLabel")!;
      definitions.add(
        identifier(source.sliceString(label.from + 1, label.to - 1)),
      );
    }
    if (node.name === "FootnoteDefinition") {
      const key = footnoteIdentifier(node);
      if (key !== null) footnotes.add(key);
      else {
        const definition = ordinaryFootnoteDefinition(node);
        if (definition) {
          definitions.add(definition.identifier);
          ordinaryFootnoteDefinitions.set(node.from, definition);
        }
      }
    }
    for (const child of children(node)) cmDefinitions(child);
  };
  for (const node of cmRoots)
    if (runs.some((run) => overlaps(run, node))) cmDefinitions(node);
  // Newly exposed definitions invalidate unresolved references outside the run.
  const referenceConflicts: Array<{ from: number; to: number }> = [];
  const referenceDependencies = (node: MarkdownNode): void => {
    if (
      (node.name === "Link" || node.name === "Image") &&
      !node.getChild("URL")
    ) {
      const marks = node.getChildren("LinkMark");
      const label = source.sliceString(marks[0].to, marks[1].from);
      const explicit = node.getChild("LinkLabel");
      const key = identifier(
        explicit
          ? source.sliceString(explicit.from + 1, explicit.to - 1) || label
          : label,
      );
      const footnote = footnoteCall(label, node.name === "Image");
      const newlyResolved =
        (!explicit &&
          footnote !== null &&
          footnotes.has(footnote) &&
          !originalFootnotes.has(footnote)) ||
        (definitions.has(key) && !originalDefinitions.has(key));
      if (newlyResolved) {
        referenceConflicts.push(node);
        includeRun(node);
      }
    }
    for (const child of children(node)) referenceDependencies(child);
  };
  referenceDependencies(tree.topNode);
  const textNode = (
    value: string,
    range: { from: number; to: number },
  ): Extract<PhrasingContent, { type: "text" }> => ({
    type: "text",
    value,
    position: position(range),
  });
  const plainText = (parts: readonly PhrasingContent[]): string =>
    parts
      .map((part) =>
        "value" in part
          ? part.value
          : "children" in part
            ? plainText(part.children)
            : "",
      )
      .join("");
  const inline = (
    node: MarkdownNode,
    from = node.from,
    to = node.to,
  ): PhrasingContent[] => {
    const result: PhrasingContent[] = [];
    const append = (part: PhrasingContent): void => {
      const previous = result.at(-1);
      if (part.type === "text" && previous?.type === "text") {
        previous.value += part.value;
        previous.position!.end = part.position!.end;
      } else result.push(part);
    };
    const gap = (start: number, end: number): void => {
      let cursor = start;
      for (const descriptor of math.filter(
        (item) => start <= item.from && item.to <= end,
      )) {
        if (cursor < descriptor.from)
          append(
            textNode(raw(cursor, descriptor.from, node), {
              from: cursor,
              to: descriptor.from,
            }),
          );
        append(canonicalMath(descriptor.index) as PhrasingContent);
        cursor = descriptor.to;
      }
      if (cursor < end)
        append(textNode(raw(cursor, end, node), { from: cursor, to: end }));
    };
    let cursor = from;
    const nested = children(node);
    const ownMath = math.filter(
      (part) =>
        from <= part.from &&
        part.to <= to &&
        !nested.some((child) => child.from <= part.from && part.to <= child.to),
    );
    // The supplied canonical model owns every mathematical child and payload.
    for (const child of nested.filter(
      (child) => !ownMath.some((part) => overlaps(part, child)),
    )) {
      if (child.to <= from || child.from >= to) continue;
      if (child.from > cursor) gap(cursor, child.from);
      const content = source.sliceString(child.from, child.to);
      if (child.name === "MathInline") {
        const expression = math.find(
          (part) => part.from === child.from && part.to === child.to,
        );
        append(
          expression
            ? (canonicalMath(expression.index) as PhrasingContent)
            : textNode(raw(child.from, child.to, child), child),
        );
      } else if (
        child.name === "Emphasis" ||
        child.name === "StrongEmphasis" ||
        child.name === "Strikethrough"
      ) {
        append({
          type:
            child.name === "Emphasis"
              ? "emphasis"
              : child.name === "StrongEmphasis"
                ? "strong"
                : "delete",
          children: inline(child),
          position: position(child),
        });
      } else if (child.name === "Escape" || child.name === "Entity")
        append(textNode(decodeString(content), child));
      else if (child.name === "HardBreak")
        append({ type: "break", position: position(child) });
      else if (child.name === "InlineCode") {
        const marks = child.getChildren("CodeMark");
        let value = raw(marks[0].to, marks[1].from, child).replace(/\n/g, " ");
        if (/^ .* $/.test(value) && /[^ ]/.test(value))
          value = value.slice(1, -1);
        append({ type: "inlineCode", value, position: position(child) });
      } else if (
        ["HTMLTag", "Comment", "ProcessingInstruction"].includes(child.name)
      )
        append({ type: "html", value: content, position: position(child) });
      else if (child.name === "Autolink" || child.name === "URL") {
        const url = child.name === "URL" ? child : child.getChild("URL")!;
        const value = source.sliceString(url.from, url.to);
        append({
          type: "link",
          url: value.startsWith("www.")
            ? `http://${value}`
            : value.includes(":")
              ? value
              : `mailto:${value}`,
          title: null,
          children: [textNode(value, url)],
          position: position(child),
        });
      } else if (child.name === "Link" || child.name === "Image") {
        const marks = child.getChildren("LinkMark");
        const label = inline(child, marks[0].to, marks[1].from);
        const url = child.getChild("URL");
        const title = child.getChild("LinkTitle");
        const explicit = child.getChild("LinkLabel");
        const labelText = source.sliceString(marks[0].to, marks[1].from);
        const explicitText = explicit
          ? source.sliceString(explicit.from + 1, explicit.to - 1)
          : null;
        const key = identifier(explicitText || labelText);
        const footnote = footnoteCall(labelText, child.name === "Image");
        const alt = plainText(label);
        if (!url && !explicit && footnote !== null && footnotes.has(footnote)) {
          if (child.name === "Image")
            append(textNode("!", { from: child.from, to: child.from + 1 }));
          append({
            type: "footnoteReference",
            identifier: footnoteKey(labelText.slice(1)),
            label: labelText.slice(1),
            position: position({
              from: child.from + (child.name === "Image" ? 1 : 0),
              to: child.to,
            }),
          });
        } else if (url) {
          const target = {
            url: destination(url),
            position: position(child),
            title: title
              ? decodeString(source.sliceString(title.from + 1, title.to - 1))
              : null,
          };
          append(
            child.name === "Link"
              ? { type: "link", ...target, children: label }
              : { type: "image", ...target, alt },
          );
        } else if (definitions.has(key)) {
          const reference = {
            identifier: key,
            position: position(child),
            label: labelText,
            referenceType: explicitText
              ? ("full" as const)
              : explicit
                ? ("collapsed" as const)
                : ("shortcut" as const),
          };
          append(
            child.name === "Link"
              ? { type: "linkReference", ...reference, children: label }
              : { type: "imageReference", ...reference, alt },
          );
        } else append(textNode(content, child));
      } else if (
        !/^(?:QuoteMark|HeaderMark|EmphasisMark|StrikethroughMark|CodeMark|LinkMark|TaskMarker)$/.test(
          child.name,
        )
      )
        append(textNode(raw(child.from, child.to, child), child));
      cursor = child.to;
    }
    if (cursor < to) gap(cursor, to);
    return result;
  };
  const literalParagraphInline = (
    node: MarkdownNode,
    from: number,
    to: number,
  ): PhrasingContent[] => {
    if (node.name === "FencedCode")
      return [textNode(raw(from, to, node), { from, to })];
    const result: PhrasingContent[] = [];
    const append = (parts: readonly PhrasingContent[]) => {
      for (const part of parts) {
        const previous = result.at(-1);
        if (part.type === "text" && previous?.type === "text") {
          previous.value += part.value;
          previous.position!.end = part.position!.end;
        } else result.push(part);
      }
    };
    let cursor = from;
    for (const child of children(node)) {
      if (
        child.to <= from ||
        child.from >= to ||
        (!typeFor(child) &&
          !/^(?:HeaderMark|ListMark|QuoteMark)$/.test(child.name))
      )
        continue;
      if (cursor < child.from) append(inline(node, cursor, child.from));
      const start = Math.max(from, child.from);
      const end = Math.min(to, child.to);
      append(
        typeFor(child)
          ? literalParagraphInline(child, start, end)
          : [
              textNode(source.sliceString(start, end), {
                from: start,
                to: end,
              }),
            ],
      );
      cursor = end;
    }
    if (cursor < to) append(inline(node, cursor, to));
    return result;
  };
  const convert = (node: MarkdownNode): RootContent => {
    const type = typeFor(node);
    const block = model.blocks.findIndex(
      (block) => block.syntax.from === node.from && block.syntax.to === node.to,
    );
    if (block >= 0 && type === "code") return canonical(block);
    const existing = original.get(`${type}:${node.from}:${node.to}`);
    if (
      existing &&
      !model.blocks.some((block) => overlaps(block.syntax, node)) &&
      !mathConflicts.some((part) => overlaps(part, node)) &&
      !referenceConflicts.some((part) => overlaps(part, node))
    )
      return existing as RootContent;
    const pos = { position: position(node) };
    const blockChildren = () =>
      convertBlocks(children(node).filter((child) => typeFor(child)));
    // Real CM code outside the ordinary model retains readonly renderer semantics.
    if (type === "code") {
      const info = node.getChild("CodeInfo");
      const [lang, ...meta] = info
        ? decodeString(source.sliceString(info.from, info.to)).split(/\s+/)
        : [];
      const texts = node.getChildren("CodeText");
      return {
        type,
        lang: lang ?? null,
        meta: meta.length ? meta.join(" ") : null,
        value: texts.length ? raw(texts[0].from, texts.at(-1)!.to, node) : "",
        ...pos,
      };
    }
    if (type === "blockquote")
      return {
        type,
        children: blockChildren() as Blockquote["children"],
        ...pos,
      };
    if (type === "list") {
      const items = blockChildren() as Extract<
        RootContent,
        { type: "listItem" }
      >[];
      const mark = node.firstChild!.getChild("ListMark")!;
      return {
        type,
        ordered: node.name === "OrderedList",
        start:
          node.name === "OrderedList"
            ? parseInt(source.sliceString(mark.from, mark.to), 10)
            : null,
        spread: items.some((item) => item.spread),
        children: items,
        ...pos,
      };
    }
    if (type === "listItem") {
      const parts = blockChildren();
      const task = node.getChild("Task");
      const marker = task?.getChild("TaskMarker");
      if (task) {
        const blocks = children(task).filter((child) => typeFor(child));
        if (blocks.length) parts.unshift(...convertBlocks(blocks));
        else
          parts.unshift({
            type: "paragraph",
            children: inline(task, marker!.to + 1),
            position: position(task),
          });
      }
      return {
        type,
        spread: parts.some(
          (part, i) =>
            i > 0 &&
            source.lineAt(offsets(part).from).number -
              source.lineAt(offsets(parts[i - 1]).to).number >
              1,
        ),
        checked: marker
          ? source.sliceString(marker.from + 1, marker.to - 1).toLowerCase() ===
            "x"
          : null,
        children: parts as ListItem["children"],
        ...pos,
      };
    }
    if (type === "math") {
      const expression = math.find(
        (part) => part.from === node.from && part.to === node.to,
      )!;
      return canonicalMath(expression.index) as RootContent;
    }
    if (type === "footnoteDefinition")
      return {
        type,
        identifier: footnoteIdentifier(node)!,
        label: footnoteLabel(node),
        children: blockChildren() as Extract<
          RootContent,
          { type: "footnoteDefinition" }
        >["children"],
        ...pos,
      };
    if (type === "paragraph") {
      return { type, children: inline(node), ...pos };
    }
    if (type === "heading") {
      const underline = node.name.startsWith("Setext")
        ? node.getChild("HeaderMark")
        : null;
      const end = underline ? source.lineAt(underline.from).from - 1 : node.to;
      const parts = inline(node, node.from, end);
      if (parts[0]?.type === "text")
        parts[0].value = parts[0].value.replace(/^[ \t]+/, "");
      const last = parts.at(-1);
      if (last?.type === "text") last.value = last.value.replace(/[ \t]+$/, "");
      return {
        type,
        depth: Number(node.name.at(-1)) as 1 | 2 | 3 | 4 | 5 | 6,
        children: parts,
        ...pos,
      };
    }
    if (type === "thematicBreak") return { type, ...pos };
    if (type === "html")
      return { type, value: raw(node.from, node.to, node), ...pos };
    if (type === "definition") {
      const label = node.getChild("LinkLabel")!,
        url = node.getChild("URL")!,
        title = node.getChild("LinkTitle");
      const value = source.sliceString(label.from + 1, label.to - 1);
      return {
        type,
        identifier: identifier(value),
        label: value,
        url: destination(url),
        title: title
          ? decodeString(source.sliceString(title.from + 1, title.to - 1))
          : null,
        ...pos,
      };
    }
    if (type === "table") {
      const separator = node.getChild("TableDelimiter")!;
      const cells = source
        .sliceString(separator.from, separator.to)
        .trim()
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split("|");
      return {
        type,
        align: cells.map((cell) => {
          const text = cell.trim();
          return text.startsWith(":")
            ? text.endsWith(":")
              ? "center"
              : "left"
            : text.endsWith(":")
              ? "right"
              : null;
        }),
        children: blockChildren() as Table["children"],
        ...pos,
      };
    }
    if (type === "tableRow")
      return {
        type,
        children: blockChildren() as TableRow["children"],
        ...pos,
      };
    if (type === "tableCell") return { type, children: inline(node), ...pos };
    if (existing) return existing as RootContent;
    throw new Error(`Unsupported Reading block ${node.name} at ${node.from}`);
  };
  const externalNodes = [...original.values()].filter(
    (node) =>
      ["footnoteDefinition", "yaml"].includes(node.type) &&
      !mathConflicts.some((part) => overlaps(part, offsets(node))) &&
      !referenceConflicts.some((part) => overlaps(part, offsets(node))),
  );
  const externalText = (
    range: { from: number; to: number },
    context: MarkdownNode,
  ): RootContent => ({
    type: "paragraph",
    children: [],
    position: position(range),
    data: {
      hName: "div",
      hProperties: { className: [READING_EXTERNAL_SOURCE] },
      hChildren: [{ type: "text", value: raw(range.from, range.to, context) }],
    },
  });
  const convertBlocks = (nodes: readonly MarkdownNode[]): RootContent[] => {
    const result: RootContent[] = [];
    const used = new Set<Nodes | { from: number; to: number }>();
    for (const node of nodes) {
      if (
        node.name === "FootnoteDefinition" &&
        footnoteIdentifier(node) === null
      ) {
        const ordinary = [...original.values()].filter(
          (part) =>
            /^(?:paragraph|definition|code|blockquote|list|heading|thematicBreak|html|table)$/.test(
              part.type,
            ) &&
            node.from <= offsets(part).from &&
            offsets(part).to <= node.to,
        );
        const blocks = ordinary.filter(
          (part) =>
            !ordinary.some(
              (parent) =>
                parent !== part &&
                offsets(parent).from <= offsets(part).from &&
                offsets(part).to <= offsets(parent).to,
            ),
        );
        if (
          blocks[0] &&
          offsets(blocks[0]).from === node.from &&
          offsets(blocks.at(-1)!).to === node.to &&
          blocks.every(
            (part) =>
              (part.type === "code" ||
                !mathConflicts.some((range) =>
                  overlaps(range, offsets(part)),
                )) &&
              !referenceConflicts.some((range) =>
                overlaps(range, offsets(part)),
              ),
          )
        ) {
          result.push(...(blocks as RootContent[]));
          continue;
        }
        const headerEnd = footnoteHeaderEnd(node);
        const body = children(node).filter((child) => typeFor(child));
        const first = body[0];
        const line = source.lineAt(node.from);
        const lastLine = source.lineAt(node.to).number;
        const context = first ?? node;
        const blank = (number: number) => {
          const row = source.line(number);
          return /^[ \t]*$/.test(raw(row.from, row.to, context));
        };
        const paragraphEnd = (from: number) => {
          let to = from;
          for (
            let number = source.lineAt(from).number;
            number <= lastLine && !blank(number);
            number++
          )
            to = Math.min(source.line(number).to, node.to);
          return to;
        };
        const definition = ordinaryFootnoteDefinitions.get(node.from);
        const continuation = line.number + 1;
        const from = definition
          ? continuation <= lastLine && !blank(continuation)
            ? containers.bodyLine(node, continuation, 4).from
            : null
          : first && source.lineAt(first.from).number <= continuation
            ? first.from
            : null;
        const to = from === null ? line.to : paragraphEnd(from);
        const parts =
          from === null ? [] : literalParagraphInline(node, from, to);
        if (definition) {
          result.push(definition);
          if (from !== null)
            result.push({
              type: "paragraph",
              children: parts,
              position: position({ from, to }),
            });
        } else {
          const header = textNode(
            decodeString(source.sliceString(node.from, headerEnd)) +
              (from !== null && from > line.to ? "\n" : ""),
            { from: node.from, to: headerEnd },
          );
          if (parts[0]?.type === "text") {
            parts[0].value = header.value + parts[0].value;
            parts[0].position!.start = point(node.from);
          } else parts.unshift(header);
          result.push({
            type: "paragraph",
            children: parts,
            position: position({ from: node.from, to }),
          });
        }
        // Without a GFM footnote container, separated four-column continuations
        // are ordinary indented code, including any fence or dollar spelling.
        let remainder = source.lineAt(to).number + 1;
        while (remainder <= lastLine && blank(remainder)) remainder++;
        if (remainder <= lastLine) {
          const from = containers.bodyLine(node, remainder, 4).from;
          result.push({
            type: "code",
            lang: null,
            meta: null,
            value: raw(from, node.to, context),
            position: position({ from, to: node.to }),
          });
        }
        continue;
      }
      const existing = externalNodes.find((owner) => {
        const range = offsets(owner);
        return range.from <= node.from && node.to <= range.to;
      });
      if (existing) {
        if (!used.has(existing)) {
          result.push(existing as RootContent);
          used.add(existing);
        }
        continue;
      }
      const nonordinary = opaque.find(
        (part) => part.node.from === node.from && part.node.to === node.to,
      );
      if (
        nonordinary &&
        !original.has(`${typeFor(node)}:${node.from}:${node.to}`) &&
        !formulas.some(({ node: formula }) => {
          const range = offsets(formula);
          return (
            !matchedMath.has(formula) &&
            range.from <= node.from &&
            node.to <= range.to
          );
        })
      ) {
        result.push(externalText(node, nonordinary.context));
        continue;
      }
      const external = excluded.find((range) => overlaps(range, node));
      const leaf = !/^(?:Blockquote|BulletList|OrderedList|ListItem)$/.test(
        node.name,
      );
      if (
        external &&
        leaf &&
        !math.some((part) => part.from <= node.from && node.to <= part.to) &&
        codes.some(({ node: code }) => {
          const range = offsets(code);
          return range.from <= external.from && external.to <= range.to;
        })
      ) {
        if (!used.has(external)) {
          const owned = nodes.filter((part) => overlaps(part, external));
          const range = {
            from: Math.min(external.from, ...owned.map((part) => part.from)),
            to: Math.max(external.to, ...owned.map((part) => part.to)),
          };
          result.push(externalText(range, node));
          used.add(external);
        }
        continue;
      }
      result.push(convert(node));
    }
    return result;
  };
  for (const run of runs.sort((a, b) => b.from - a.from)) {
    const start = root.children.findIndex((child) =>
      overlaps(offsets(child), run),
    );
    const count = root.children.filter((child) =>
      overlaps(offsets(child), run),
    ).length;
    root.children.splice(
      start,
      count,
      ...convertBlocks(cmRoots.filter((node) => overlaps(node, run))),
    );
  }
}

export function readingCodeHandler(state: State, node: Code): Element {
  const block = node.data?.readingCodeBlock;
  const code: Element = {
    type: "element",
    tagName: "code",
    properties:
      block === undefined && node.lang
        ? { className: [`language-${node.lang.split(/\s+/)[0]}`] }
        : {},
    children: [
      {
        type: "text",
        value: node.value,
      },
    ],
  };
  state.patch(node, code);
  const pre: Element = {
    type: "element",
    tagName: "pre",
    // Standalone ReadingView has no retained CM model. Its parsed Markdown
    // code blocks still use the same display/highlighter as retained blocks.
    properties: {
      dataMdCodeBlock: block === undefined ? "" : String(block),
      dataMdCodeLanguage: node.lang ?? "",
    },
    children: [code],
  };
  state.patch(node, pre);
  return pre;
}
