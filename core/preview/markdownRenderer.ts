import { inlineHtmlDepthChange } from "./inlineHtmlScope";
import { findBlockAnchor } from "../editor/links/fragments";
import { applyReadingFixedTabs } from "./fixedTabs";
import { remarkWikiImages } from "./wikiImage";
import { applyReadingHtml } from "./htmlSourceDisplay";
import {
  DEFAULT_EDITOR_BLOCK_DISPLAY,
  type EditorBlockDisplaySettings,
} from "../editor/blockDisplay";
import { htmlSourceModel } from "../editor/htmlSourceContext";
import { FIXED_TAB_CLASS } from "../markdown/fixedTabs";
import { shorthandRanges } from "../markdown/shorthand";
import { remarkShorthand, readingShorthandHandler } from "./shorthand";
import { markdownComments } from "../markdown/comments";
import { remarkCommentSyntax, remarkHideComments } from "./comments";
import {
  applyReadingCallouts,
  applyReadingCalloutDisplay,
  type ReadingCallouts,
  type ReadingCalloutDescriptor,
} from "./calloutSource";
import type { MarkdownTree } from "../editor/markdownContext";
import type {
  Element,
  Parent as HastParent,
  Properties,
  Root as HastRoot,
  Text as HastText,
} from "hast";
import type {
  Parent as MdastParent,
  Nodes as MdastNodes,
  Root as MdastRoot,
  Text as MdastText,
} from "mdast";
import { Text } from "@codemirror/state";
import type { Handler } from "mdast-util-to-hast";
import rehypeSanitize, {
  defaultSchema,
  type Options as SanitizeSchema,
} from "rehype-sanitize";
import rehypeSlug from "rehype-slug";
import rehypeStringify from "rehype-stringify";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified, type Plugin } from "unified";
import { renderMathSequence } from "../markdown/mathSequence";
import { createMathMarkdownSupport } from "../markdown/mathGrammar";
import { htmlTableContentToHast } from "./htmlTableDisplay";
import { applyReadingHtmlTables } from "./htmlTableSource";
import type { ReadingCodeSource } from "../editor/features/codeBlock/model";
import {
  applyReadingCodeSource,
  readingCodeHandler,
  READING_EXTERNAL_SOURCE,
} from "./codeBlockSource";
import {
  remarkParagraphSpacing,
  READING_SPACING_BEFORE,
  READING_SPACING_AFTER,
  READING_GAP,
  READING_EMPTY,
  READING_WHITESPACE,
  READING_PARAGRAPH,
  READING_BODY_GAP,
} from "./paragraphSpacing";
import {
  resolveMarkdownTarget,
  type MarkdownTarget,
  type ResourceContext,
} from "./resourceResolver";
import { parseWikiLinks } from "./wikiLinks";

export type PreviewTarget = MarkdownTarget | { kind: "wiki"; target: string };

export interface MarkdownRenderContext extends ResourceContext {
  locale?: "en-US" | "zh-CN";
  readingCodeSource?: ReadingCodeSource;
  viewportAnchors?: boolean;
  blockDisplay?: EditorBlockDisplaySettings;
}

export interface RenderedMarkdown {
  html: string;
  targets: ReadonlyMap<string, PreviewTarget>;
  callouts?: readonly ReadingCalloutDescriptor[];
}

export const READING_HEADING_ID_PREFIX = "user-content-";

interface MarkdownRenderData {
  context: MarkdownRenderContext;
  targets: Map<string, PreviewTarget>;
  nextTarget: number;
  math: Array<{ source: string; html: string; numberBefore: number }>;
  cellBreaks: Set<MdastNodes>;
  htmlTables: ReturnType<typeof applyReadingHtmlTables>;
  admittedHtml: ReadonlyMap<MdastNodes, Element[]>;
  source: Text;
  tree: MarkdownTree;
  callouts: ReadingCallouts;
  descriptors: readonly ReadingCalloutDescriptor[];
}

declare module "vfile" {
  interface DataMap {
    markdownRender: MarkdownRenderData;
  }
}

const sanitizeSchema: SanitizeSchema = {
  ...defaultSchema,
  clobberPrefix: "",
  tagNames: [...defaultSchema.tagNames!, "mark", "u", "video"],
  attributes: {
    ...defaultSchema.attributes,
    details: [...(defaultSchema.attributes?.details ?? []), "open"],
    a: [...(defaultSchema.attributes?.a ?? []), "dataMdTarget"],
    div: [
      ...(defaultSchema.attributes?.div ?? []),
      [
        "className",
        "math",
        "math-display",
        READING_GAP,
        READING_EMPTY,
        READING_WHITESPACE,
        READING_BODY_GAP,
        READING_EXTERNAL_SOURCE,
      ],
      "ariaHidden",
      "dataMdMath",
      "dataMdHtmlTable",
    ],
    img: [...(defaultSchema.attributes?.img ?? []), "dataMdTarget", "width"],
    video: ["controls", "preload", "dataMdTarget"],
    sub: [
      ...(defaultSchema.attributes?.sub ?? []),
      ["className", "paraflow-live-subscript"],
    ],
    sup: [
      ...(defaultSchema.attributes?.sup ?? []),
      ["className", "paraflow-live-superscript"],
    ],
    pre: [
      ...(defaultSchema.attributes?.pre ?? []),
      "dataMdCodeBlock",
      "dataMdCodeLanguage",
    ],
    span: [
      ...(defaultSchema.attributes?.span ?? []),
      ["className", "math", "math-inline", FIXED_TAB_CLASS],
      "dataMdTarget",
      "dataMdDisabled",
      "dataMdImage",
      "dataMdMath",
      ["dataMdTask", "checked", "unchecked"],
    ],
  },
};

for (const tag of ["p", "h1", "h2", "h3", "h4", "h5", "h6"]) {
  const attributes = defaultSchema.attributes?.[tag] ?? [];
  const classes = attributes.find(
    (attribute) => Array.isArray(attribute) && attribute[0] === "className",
  );
  sanitizeSchema.attributes![tag] = [
    ...attributes.filter(
      (attribute) =>
        !(Array.isArray(attribute) && attribute[0] === "className"),
    ),
    [
      "className",
      ...(Array.isArray(classes) ? classes.slice(1) : []),
      READING_SPACING_BEFORE,
      READING_SPACING_AFTER,
      ...(tag === "p" ? [READING_PARAGRAPH] : []),
    ],
    ...(tag === "p" ? ["dataMdBlockId"] : []),
  ];
}

function wikiTextNode(
  token: ReturnType<typeof parseWikiLinks>[number],
): MdastText {
  const target =
    token.heading === undefined
      ? token.target
      : `${token.target}#${token.heading}`;
  return {
    type: "text",
    value: token.displayText,
    data: {
      hName: "a",
      hProperties: { dataMdWikiTarget: target } as Properties,
    },
  };
}

function splitWikiText(node: MdastText): MdastText[] {
  const tokens = parseWikiLinks(node.value, { decodeEscapes: false });
  if (tokens.length === 0) {
    return [node];
  }

  const result: MdastText[] = [];
  let cursor = 0;
  for (const token of tokens) {
    if (token.from > cursor) {
      result.push({
        type: "text",
        value: node.value.slice(cursor, token.from),
      });
    }
    result.push(wikiTextNode(token));
    cursor = token.to;
  }
  if (cursor < node.value.length) {
    result.push({ type: "text", value: node.value.slice(cursor) });
  }
  return result;
}

const phrasingParentTypes = new Set([
  "delete",
  "emphasis",
  "heading",
  "link",
  "linkReference",
  "paragraph",
  "strong",
  "tableCell",
]);

function transformWikiText(parent: MdastParent, insideLink = false): void {
  const tracksInlineHtml = phrasingParentTypes.has(parent.type);
  let rawHtmlDepth = 0;
  for (let index = 0; index < parent.children.length; index += 1) {
    const child = parent.children[index];
    if (child.type === "html") {
      if (tracksInlineHtml) {
        rawHtmlDepth = Math.max(
          0,
          rawHtmlDepth + inlineHtmlDepthChange(child.value),
        );
      }
      continue;
    }
    if (child.type === "text" && !insideLink && rawHtmlDepth === 0) {
      const replacement = splitWikiText(child);
      parent.children.splice(index, 1, ...replacement);
      index += replacement.length - 1;
      continue;
    }
    if ("children" in child) {
      transformWikiText(
        child as MdastParent,
        insideLink ||
          rawHtmlDepth > 0 ||
          child.type === "link" ||
          child.type === "linkReference",
      );
    }
  }
}

function markReadingBlockAnchors(node: MdastNodes, source: Text): void {
  if (node.type === "paragraph") {
    const tail = node.children.at(-1);
    const from = node.position?.start.offset;
    const to = tail?.position?.end.offset;
    if (
      tail?.type === "text" &&
      from !== undefined &&
      to !== undefined &&
      to === node.position?.end.offset
    ) {
      const sourceLine = source.lineAt(to);
      const anchor = findBlockAnchor(
        source.sliceString(Math.max(from, sourceLine.from), to),
      );
      const renderedAnchor = findBlockAnchor(tail.value);
      if (anchor && renderedAnchor?.[0] === anchor[0]) {
        tail.value = tail.value.slice(0, renderedAnchor[1]);
        node.data ??= {};
        node.data.hProperties = {
          ...node.data.hProperties,
          dataMdBlockId: anchor[0],
        };
      }
    }
  }
  if ("children" in node) {
    for (const child of node.children) markReadingBlockAnchors(child, source);
  }
}

const remarkWikiLinks: Plugin<[], MdastRoot> = () => (tree, file) => {
  markReadingBlockAnchors(tree, renderData(file.data.markdownRender).source);
  transformWikiText(tree);
};

const remarkFixedTabs: Plugin<[], MdastRoot> = () => (tree, file) => {
  const data = renderData(file.data.markdownRender);
  applyReadingFixedTabs(tree, data.source, data.tree);
};

const remarkReadingCode: Plugin<[], MdastRoot> = () => (tree, file) => {
  const source = renderData(file.data.markdownRender).context.readingCodeSource;
  if (source) applyReadingCodeSource(tree, source);
};

const readingHtmlParser = createMathMarkdownSupport().language.parser;
const remarkCallouts: Plugin<[], MdastRoot> = () => (root, file) => {
  const data = renderData(file.data.markdownRender);
  data.callouts = applyReadingCallouts(root, data.source, data.tree);
};
const trustedCallouts: Plugin<[], HastRoot> = () => (root, file) => {
  const data = renderData(file.data.markdownRender);
  data.descriptors = applyReadingCalloutDisplay(root, data.callouts);
};
const remarkHtmlTables: Plugin<[], MdastRoot> = () => (root, file) => {
  const data = renderData(file.data.markdownRender);
  data.htmlTables = applyReadingHtmlTables(
    root,
    data.source,
    data.tree,
    data.context,
  );
};

const remarkRenderMath: Plugin<[], MdastRoot> = () => (tree, file) => {
  const data = renderData(file.data.markdownRender);
  const formulas: Array<Extract<MdastNodes, { type: "math" | "inlineMath" }>> =
    [];
  const visit = (node: MdastNodes): void => {
    if (node.type === "math" || node.type === "inlineMath") formulas.push(node);
    if ("children" in node) for (const child of node.children) visit(child);
  };
  visit(tree);
  if (!formulas.length) return;
  formulas.sort(
    (a, b) => a.position!.start.offset! - b.position!.start.offset!,
  );
  const renders = data.context.blockDisplay?.mathPreview === false ? null : renderMathSequence(
    formulas.map(node => ({ source: node.value, display: node.type === "math" })),
    data.context.blockDisplay?.math,
  ).values;
  for (const node of formulas) {
    if (!renders) {
      node.data = {
        hName: node.type === "math" ? "pre" : "code",
        hChildren: [
          {
            type: "text",
            value: data.source.sliceString(
              node.position!.start.offset!,
              node.position!.end.offset!,
            ),
          },
        ],
      };
      continue;
    }
    const index = data.math.length;
    data.math.push(renders[index]);
    node.data = {
      hName: node.type === "math" ? "div" : "span",
      hProperties: { dataMdMath: String(index) },
      hChildren: [],
    };
  }
};

// Only our generated math tokens survive sanitization into this trusted output.
const trustedMath: Plugin<[], HastRoot> = () => (tree, file) => {
  const data = renderData(file.data.markdownRender);
  const visit = (parent: HastParent): void => {
    for (const child of parent.children) {
      if (child.type !== "element") continue;
      const token = child.properties.dataMdMath;
      if (token !== undefined) {
        const rendered = data.math[Number(token)];
        child.properties = {
          className: ["paraflow-math-render"],
          dataMathSource: rendered.source,
          style: `counter-reset: katexEqnNo ${rendered.numberBefore} mmlEqnNo ${rendered.numberBefore}`,
        };
        child.children = [{ type: "raw", value: rendered.html }];
      } else visit(child);
    }
  };
  visit(tree);
};

const trustedHtmlTables: Plugin<[], HastRoot> = () => (tree, file) => {
  const data = renderData(file.data.markdownRender);
  const visit = (parent: HastParent): void => {
    for (let index = 0; index < parent.children.length; index++) {
      const child = parent.children[index];
      if (child.type !== "element") continue;
      const token = child.properties.dataMdHtmlTable;
      if (token !== undefined) {
        const table = htmlTableContentToHast(
          data.htmlTables.contents[Number(token)],
          (target) => registerTarget(data, target),
        );
        table.position = child.position;
        parent.children[index] = table;
      } else visit(child);
    }
  };
  visit(tree);
};

function renderData(value: unknown): MarkdownRenderData {
  if (typeof value !== "object" || value === null) {
    throw new TypeError("Markdown render data is required");
  }
  return value as MarkdownRenderData;
}

function properties(element: Element): Record<string, unknown> {
  return element.properties as unknown as Record<string, unknown>;
}

function text(value: string): HastText {
  return { type: "text", value };
}

function disabledTarget(
  element: Element,
  targetId: string,
  children: Element["children"] = element.children,
  image = false,
): Element {
  return {
    type: "element",
    tagName: "span",
    properties: {
      dataMdTarget: targetId,
      dataMdDisabled: "true",
      ...(image ? { dataMdImage: true } : {}),
      ...(typeof element.properties.title === "string"
        ? { title: element.properties.title }
        : {}),
    } as Properties,
    children,
    position: element.position,
  };
}

function mediaTarget(
  source: string,
  context: ResourceContext,
  base: "note" | "root",
): MarkdownTarget {
  const target = resolveMarkdownTarget(source, context, base);
  return target.kind === "local"
    ? target
    : {
        kind: "blocked",
        reason:
          target.kind === "blocked" ? target.reason : "unsupported-scheme",
      };
}

function registerTarget(
  data: MarkdownRenderData,
  target: PreviewTarget,
): string {
  const id = `target-${data.nextTarget}`;
  data.nextTarget += 1;
  data.targets.set(id, target);
  return id;
}

function transformTargets(tree: HastRoot, data: MarkdownRenderData): void {
  const visit = (parent: HastParent): void => {
    for (let index = 0; index < parent.children.length; index += 1) {
      const child = parent.children[index];
      if (child.type !== "element") {
        continue;
      }

      const props = properties(child);
      if (child.tagName === "input") {
        // Gecko's privileged innerHTML strips form controls; carry task state as inert markup.
        child.tagName = "span";
        child.properties = {
          dataMdTask: props.checked === true ? "checked" : "unchecked",
        } as Properties;
        child.children = [];
        continue;
      }
      const wikiTarget = props.dataMdWikiTarget;
      if (typeof wikiTarget === "string") {
        const targetId = registerTarget(data, wikiTarget.startsWith("#")
          ? { kind: "fragment", fragment: wikiTarget.slice(1) }
          : { kind: "wiki", target: wikiTarget });
        child.properties = { dataMdTarget: targetId } as Properties;
        continue;
      }

      if (child.tagName === "a") {
        if (
          props.dataFootnoteRef !== undefined ||
          props.dataFootnoteBackref !== undefined
        ) {
          const href = props.href;
          if (typeof href === "string") {
            const target = resolveMarkdownTarget(href, data.context);
            const targetId = registerTarget(data, target);
            child.properties = {
              ...child.properties,
              dataMdTarget: targetId,
            } as Properties;
          }
          visit(child);
          continue;
        }
        const href = props.href;
        if (typeof href === "string") {
          const target = resolveMarkdownTarget(href, data.context);
          const targetId = registerTarget(data, target);
          if (target.kind === "blocked") {
            const disabled = disabledTarget(child, targetId);
            parent.children[index] = disabled;
            visit(disabled);
          } else {
            child.properties = {
              dataMdTarget: targetId,
              ...(typeof props.title === "string"
                ? { title: props.title }
                : {}),
            } as Properties;
            visit(child);
          }
          continue;
        }
      }

      if (child.tagName === "video" && typeof props.src === "string") {
        const target = mediaTarget(props.src, data.context, "note");
        const targetId = registerTarget(data, target);
        if (target.kind === "local") {
          child.properties = { controls: true, preload: "metadata", dataMdTarget: targetId };
        } else {
          parent.children[index] = disabledTarget(child, targetId, [text(props.src)]);
        }
        continue;
      }

      if (child.tagName === "img") {
        const wiki = typeof props.dataMdWikiImage === "string";
        const source = wiki ? props.dataMdWikiImage : props.src;
        if (typeof source === "string") {
          const target = mediaTarget(
            source,
            data.context,
            wiki ? "root" : "note",
          );
          const targetId = registerTarget(data, target);
          const alt = typeof props.alt === "string" ? props.alt : "";
          if (target.kind === "blocked") {
            parent.children[index] = disabledTarget(
              child,
              targetId,
              alt.length === 0 ? [] : [text(alt)],
              true,
            );
          } else {
            child.properties = {
              ...(alt.length === 0 ? {} : { alt }),
              dataMdTarget: targetId,
              ...(wiki && typeof props.width === "number"
                ? { width: props.width }
                : {}),
              ...(typeof props.title === "string"
                ? { title: props.title }
                : {}),
            } as Properties;
          }
          continue;
        }
      }

      visit(child);
    }
  };

  visit(tree);
}

const targetPlugin: Plugin<[], HastRoot> = () => (tree, file) => {
  transformTargets(tree, renderData(file.data.markdownRender));
};

const readingViewportBlocks = new Set([
  "blockquote",
  "details",
  "div",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "li",
  "p",
  "pre",
  "summary",
  "table",
  "tr",
]);

const trustedViewportAnchors: Plugin<[], HastRoot> = () => (root, file) => {
  if (!renderData(file.data.markdownRender).context.viewportAnchors) return;
  const visit = (parent: HastParent): void => {
    for (const element of parent.children) {
      if (element.type !== "element") continue;
      const from = element.position?.start.offset;
      const to = element.position?.end.offset;
      if (
        from !== undefined &&
        to !== undefined &&
        readingViewportBlocks.has(element.tagName)
      ) {
        element.properties.dataMdSourceFrom = from;
        element.properties.dataMdSourceTo = to;
      }
      // Inline Markdown, link targets and repeated labels break textContent offsets.
      // Plain paragraphs already have a block anchor. Keep offsets only for mixed content.
      const children = element.children;
      if (children.length > 1 || !element.properties.dataMdSourceTo ||
          children[0]?.position?.start.offset !== from) {
        const starts = children.filter((child): child is HastText => child.type === "text")
          .map(child => child.position?.start.offset ?? -1);
        if (starts.some(start => start >= 0)) element.properties.dataMdTextStarts = starts.join(",");
      }
      visit(element);
    }
  };
  visit(root);
};

const localizeFootnotes: Plugin<[], HastRoot> = () => (tree, file) => {
  const data = renderData(file.data.markdownRender);
  if (data.context.locale !== "zh-CN") {
    return;
  }

  const visit = (parent: HastParent): void => {
    for (const child of parent.children) {
      if (child.type !== "element") {
        continue;
      }
      const props = properties(child);
      if (child.tagName === "h2" && props.id === "footnote-label") {
        child.children = [text("脚注")];
      }
      if (
        child.tagName === "a" &&
        props.dataFootnoteBackref !== undefined &&
        typeof props.ariaLabel === "string"
      ) {
        props.ariaLabel = props.ariaLabel.replace(
          /^Back to reference /,
          "返回引用 ",
        );
      }
      visit(child);
    }
  };

  visit(tree);
};

const remarkCellBreaks: Plugin<[], MdastRoot> = () => (tree, file) => {
  const breaks = renderData(file.data.markdownRender).cellBreaks;
  const visit = (node: MdastNodes, owners: string[] | null): void => {
    if (node.type === "tableCell") owners = [];
    if (node.type === "html" && owners) {
      const closing = /^<\s*\/\s*([A-Za-z][\w:-]*)\b/.exec(node.value);
      if (closing) {
        const index = owners.lastIndexOf(closing[1].toLowerCase());
        if (index !== -1) owners.splice(index);
      } else if (inlineHtmlDepthChange(node.value) > 0) {
        owners.push(
          /^<\s*([A-Za-z][\w:-]*)\b/.exec(node.value)![1].toLowerCase(),
        );
      } else if (!owners.length && /^<br[ \t]*\/?>$/i.test(node.value)) {
        breaks.add(node);
      }
    } else if ("children" in node) {
      for (const child of node.children) visit(child, owners);
    }
  };
  visit(tree, null);
};

const remarkAdmittedHtml: Plugin<[], MdastRoot> = () => (root, file) => {
  const data = renderData(file.data.markdownRender);
  data.admittedHtml = applyReadingHtml(
    root,
    data.source,
    htmlSourceModel(data.source, data.tree),
    (node) =>
      data.htmlTables.placeholders.has(node) || data.cellBreaks.has(node),
    data.context.blockDisplay?.htmlBlocks !== false,
  );
};

const readingHtml: Handler = (state, node) => {
  const data = renderData(state.options.file!.data.markdownRender);
  const table = data.htmlTables.placeholders.get(node);
  if (table !== undefined) {
    const placeholder: Element = {
      type: "element",
      tagName: "div",
      properties: { dataMdHtmlTable: String(table) },
      children: [],
    };
    state.patch(node, placeholder);
    return placeholder;
  }
  return (
    data.admittedHtml.get(node) ??
    (data.cellBreaks.has(node)
      ? { type: "element", tagName: "br", properties: {}, children: [] }
      : undefined)
  );
};

const markdownProcessor = unified()
  .use(remarkParse)
  .use(remarkFrontmatter, ["yaml"])
  .use(remarkGfm, { singleTilde: false })
  .use(remarkMath)
  .use(remarkHideComments)
  .use(remarkReadingCode)
  .use(remarkCallouts)
  .use(remarkHtmlTables)
  .use(remarkRenderMath)
  .use(remarkParagraphSpacing)
  .use(remarkFixedTabs)
  .use(remarkWikiLinks)
  .use(remarkCellBreaks)
  .use(remarkAdmittedHtml)
  .use(remarkRehype, {
    footnoteBackContent: () => [],
    handlers: {
      code: readingCodeHandler,
      html: readingHtml,
      paraflowShorthand: readingShorthandHandler,
      paraflowHighlight: readingShorthandHandler,
    },
  })
  .use(localizeFootnotes)
  .use(targetPlugin)
  .use(rehypeSanitize, sanitizeSchema)
  .use(rehypeSlug, { prefix: READING_HEADING_ID_PREFIX })
  .use(trustedMath)
  .use(trustedHtmlTables)
  .use(trustedCallouts)
  .use(trustedViewportAnchors)
  .use(rehypeStringify, { allowDangerousHtml: true })
  .freeze();

export function readMarkdownDefinitionFacts(source: string): {
  links: ReadonlySet<string>;
  footnotes: ReadonlySet<string>;
} {
  const links = new Set<string>(),
    footnotes = new Set<string>();
  const visit = (node: MdastNodes): void => {
    if (node.type === "definition") links.add(node.identifier.toUpperCase());
    else if (node.type === "footnoteDefinition")
      footnotes.add(node.identifier.toUpperCase());
    if ("children" in node) for (const child of node.children) visit(child);
  };
  visit(markdownProcessor.parse(source));
  return { links, footnotes };
}

export function renderMarkdown(
  source: string,
  context: MarkdownRenderContext,
): RenderedMarkdown {
  const normalized = source.replace(/\r\n?/g, "\n");
  const retained = context.readingCodeSource;
  const readingSource =
    retained?.model.source ?? Text.of(normalized.split("\n"));
  const readingTree =
    retained?.tree ?? readingHtmlParser.parse(readingSource.toString());
  const blockDisplay = context.blockDisplay ?? DEFAULT_EDITOR_BLOCK_DISPLAY;
  const shorthands = shorthandRanges(readingSource, readingTree).filter(
    ({ kind }) =>
      (kind !== "subscript" || blockDisplay.subscript) &&
      (kind !== "superscript" || blockDisplay.superscript),
  );
  const targets = new Map<string, PreviewTarget>();
  const data: MarkdownRenderData = {
    context,
    source: readingSource,
    tree: readingTree,
    callouts: [],
    descriptors: [],
    targets,
    nextTarget: 1,
    math: [],
    cellBreaks: new Set(),
    htmlTables: { contents: [], placeholders: new Map() },
    admittedHtml: new Map(),
  };

  return {
    html: String(
      markdownProcessor()
        .use(remarkShorthand, shorthands)
        .use(remarkCommentSyntax, markdownComments(readingSource, readingTree))
        .use(remarkWikiImages, readingSource, readingTree)
        .processSync({
          value: normalized,
          data: { markdownRender: data },
        }),
    ),
    targets,
    callouts: data.descriptors,
  };
}
