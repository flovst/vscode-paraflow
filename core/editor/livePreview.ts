import { EDITOR_TYPOGRAPHY } from "./themes/appearance";
import { CODE_FONT_FAMILY } from "./themes/documentThemes";
import {
  inlineHtmlElementRanges,
  type SyntaxNodeLike,
} from "../markdown/inlineHtml";
import {
  fixedTabRanges,
  FIXED_TAB_CLASS,
  FIXED_TAB_STYLE,
} from "../markdown/fixedTabs";
export {
  inlineHtmlElementRanges,
  type SyntaxNodeLike,
} from "../markdown/inlineHtml";
import { syntaxTree } from "@codemirror/language";
import { shorthandRangeAt, SHORTHAND_STYLES } from "../markdown/shorthand";
import type { SyntaxNode, Tree } from "@lezer/common";
import { EditorState, Facet, Text, type Extension } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  type ViewUpdate,
  ViewPlugin,
  WidgetType,
} from "@codemirror/view";
import { renderMath } from "../markdown/mathRenderer";
import { documentText } from "../markdown/documentText";
import { buildMathSourceModel, firstMathEndingAtOrAfter, mathBodyText } from "../markdown/mathSource";
import { mathRenders, type MathRender } from "./features/math/renders";
import { editorFrontmatter } from "../markdown/frontmatter";
import { createMathMarkdownSupport } from "../markdown/mathGrammar";
import { parseWikiImageEmbed } from "../markdown/wikiImage";
import { editorContentOptions } from "./contentOptions";
import { editorBlockDisplay } from "./blockDisplay";
import type { HtmlSourceElement } from "../markdown/htmlSource";
import { htmlSourceModel } from "./htmlSourceContext";
import { htmlBlockPresentation } from "./features/htmlBlockPresentation";
import { buildSourceLinkIndex, sourceLinkAt } from "./links/sourceModel";

import {
  parseWikiLinks,
  wikiDisplayMap,
  type WikiDisplayMap,
  type WikiLinkToken,
} from "../preview/wikiLinks";
import {
  SOURCE_DELIMITER_CLASS,
  SOURCE_DELIMITER_COLOR,
  SOURCE_DESTINATION_CLASS,
  SOURCE_TITLE_CLASS,
} from "./inlineSourceStyle";
import {
  createWikiSourcePointerExtension,
  type WikiSourcePointerHit,
} from "./interaction/wikiSourcePointer";
import { headingProjectionEnabled } from "./features/heading/projection";
import { markdownMathModel } from "./markdownContext";
import { footnoteContext } from "./features/footnote/context";
import {
  calloutBodyAllowsRange,
  calloutForQuote,
  calloutSourceIndex,
} from "./features/callout/sourceModel";
import {
  imageOwnedRanges,
  imageResolutionDecisions,
} from "./features/image/ownership";
import {
  createInlineRevealPointerExtension,
  inlineRevealPointerHeld,
} from "./interaction/inlineReveal";

export interface LivePreviewRange {
  from: number;
  to: number;
}

export const footnoteBodyProjectionEnabled = Facet.define<boolean, boolean>({
  combine: (values) => values.some(Boolean),
});

export interface LivePreviewDescriptionOptions {
  visibleRanges: readonly LivePreviewRange[];
  selections: readonly LivePreviewRange[];
}

export interface LivePreviewDependencies {
  imageUri(source: string, syntax?: "wiki"): string | undefined;
}

export type LivePreviewDescriptor =
  | { kind: "hide"; from: number; to: number }
  | {
      kind: "style";
      from: number;
      to: number;
      className: string;
      tagName?: string;
    }
  | { kind: "replace"; from: number; to: number; text: string }
  | { kind: "wiki"; from: number; to: number; map: WikiDisplayMap }
  | {
      kind: "image";
      from: number;
      to: number;
      uri: string;
      path: string;
      alt: string;
      width?: number;
    }
  | {
      kind: "math";
      from: number;
      to: number;
      source: string;
      display: boolean;
      render?: MathRender;
    };

type WidgetDescriptor = Exclude<
  LivePreviewDescriptor,
  { kind: "hide" } | { kind: "style" }
>;
type MathDescriptor = Extract<LivePreviewDescriptor, { kind: "math" }>;
type StyleDescriptor = Extract<LivePreviewDescriptor, { kind: "style" }>;

const opaqueNodeNames = new Set([
  "Table",
  "FencedCode",
  "CodeBlock",
  "HTMLBlock",
  "FootnoteDefinition",
]);

const wikiExcludedNodeNames = new Set([
  "InlineCode",
  "Image",
  "Autolink",
  "HTMLTag",
]);

const linkNodeNames = new Set(["Link"]);

const emptyImageDependencies: LivePreviewDependencies = {
  imageUri: () => undefined,
};

export function livePreviewMarkdownSupport(): Extension {
  return createMathMarkdownSupport();
}

function intersects(left: LivePreviewRange, right: LivePreviewRange): boolean {
  if (right.from === right.to) {
    return right.from >= left.from && right.from <= left.to;
  }
  return right.from < left.to && right.to > left.from;
}

function isActive(
  from: number,
  to: number,
  selections: readonly LivePreviewRange[],
): boolean {
  return selections.some((selection) => intersects({ from, to }, selection));
}

// A Wiki link stays rendered while a selection merely crosses over it. Obsidian
// reveals the source when either selection endpoint is inside the link.
function isWikiEndpointActive(
  from: number,
  to: number,
  selections: readonly LivePreviewRange[],
): boolean {
  return selections.some((selection) => {
    const endpoints = selection.from === selection.to
      ? [selection.from]
      : [selection.from, selection.to];
    return endpoints.some((point) => point >= from && point <= to);
  });
}

function childNodes(node: SyntaxNodeLike, name: string): SyntaxNodeLike[] {
  const children: SyntaxNodeLike[] = [];
  for (let child = node.firstChild; child !== null; child = child.nextSibling) {
    if (child.name === name) children.push(child);
  }
  return children;
}

function sourceStyle(
  { from, to }: LivePreviewRange,
  className = SOURCE_DELIMITER_CLASS,
): StyleDescriptor {
  return { kind: "style", from, to, className };
}

function markdownLinkSourceStyles(
  source: string,
  markers: readonly LivePreviewRange[],
  url: LivePreviewRange,
  title?: LivePreviewRange,
): StyleDescriptor[] {
  const styles = markers.map((range) => sourceStyle(range));
  if (source[url.from] === "<") {
    styles.push(
      sourceStyle({ from: url.from, to: url.from + 1 }),
      sourceStyle(
        { from: url.from + 1, to: url.to - 1 },
        SOURCE_DESTINATION_CLASS,
      ),
      sourceStyle({ from: url.to - 1, to: url.to }),
    );
  } else {
    styles.push(sourceStyle(url, SOURCE_DESTINATION_CLASS));
  }
  if (title) {
    styles.push(
      sourceStyle({ from: title.from, to: title.from + 1 }),
      sourceStyle(
        { from: title.from + 1, to: title.to - 1 },
        SOURCE_TITLE_CLASS,
      ),
      sourceStyle({ from: title.to - 1, to: title.to }),
    );
  }
  return styles.filter(({ from, to }) => from < to);
}

const mathNodeNames = new Set(["MathInline", "MathBlock"]);
const escapeNodeNames = new Set(["Escape"]);
const wikiTargetClass = "paraflow-live-wiki-target";

function nestedRanges(
  node: SyntaxNodeLike,
  names: ReadonlySet<string>,
): LivePreviewRange[] {
  const ranges: LivePreviewRange[] = [];
  const visit = (parent: SyntaxNodeLike): void => {
    for (
      let child = parent.firstChild;
      child !== null;
      child = child.nextSibling
    ) {
      if (names.has(child.name)) {
        ranges.push({ from: child.from, to: child.to });
      } else {
        visit(child);
      }
    }
  };
  visit(node);
  return ranges;
}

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

function isOpaqueNode(node: SyntaxNodeLike, source: string): boolean {
  if (opaqueNodeNames.has(node.name)) return true;
  const nodeSource = source.slice(node.from, node.to);
  if (node.name === "Paragraph") {
    return /^\s*(?:\[\^[^\]\r\n]+\]:|:::(?:\s|$))/.test(nodeSource);
  }
  return false;
}

export function livePreviewMathDescriptors(
  tree: ReturnType<typeof syntaxTree>,
  source: string,
  rawHtmlRanges: readonly LivePreviewRange[],
  visibleRanges: readonly LivePreviewRange[] = [{ from: 0, to: source.length }],
): MathDescriptor[] {
  const text = Text.of(source.split("\n"));
  const literal = [...rawHtmlRanges];
  const metadata = editorFrontmatter({
    length: text.length,
    read: (from, to) => text.sliceString(from, to),
  });
  if (metadata) literal.push(metadata);
  tree.iterate({
    enter(node) {
      if (
        /^(?:InlineCode|FencedCode|CodeBlock|HTMLBlock|HTMLTag|URL|LinkTitle|Autolink)$/.test(
          node.name,
        )
      ) {
        literal.push({ from: node.from, to: node.to });
        return false;
      }
    },
  });
  const model = buildMathSourceModel(text, tree, literal);
  return model.expressions.flatMap((expression, index) =>
    visibleRanges.some(
      (range) =>
        range.from < expression.syntax.to && expression.syntax.from < range.to,
    )
      ? [
          {
            kind: "math" as const,
            ...expression.syntax,
            source: mathBodyText(model, index),
            display: expression.display,
          },
        ]
      : [],
  );
}

function pushDescriptor(
  descriptors: LivePreviewDescriptor[],
  seen: Set<string>,
  descriptor: LivePreviewDescriptor,
): void {
  const key = `${descriptor.kind}:${descriptor.from}:${descriptor.to}${
    descriptor.kind === "style" ? `:${descriptor.className}` : ""
  }`;
  if (seen.has(key)) return;
  seen.add(key);
  descriptors.push(descriptor);
}

function pushSemanticStyle(
  descriptors: LivePreviewDescriptor[],
  seen: Set<string>,
  source: string,
  from: number,
  to: number,
  className: string,
): void {
  while (from < to && /\s/.test(source[from]!)) from += 1;
  while (to > from && /\s/.test(source[to - 1]!)) to -= 1;
  if (from === to) return;
  pushDescriptor(descriptors, seen, {
    kind: "style",
    from,
    to,
    className,
  });
}

function describeState(
  state: EditorState,
  tree: Tree,
  options: LivePreviewDescriptionOptions,
  dependencies: LivePreviewDependencies,
  frozenInlineRanges?: readonly LivePreviewRange[],
  inlineRoot?: SyntaxNode,
): {
  descriptors: LivePreviewDescriptor[];
  activeInlineRanges: LivePreviewRange[];
} {
  const source = documentText(state.doc);
  const blockDisplay = state.facet(editorBlockDisplay);
  const metadata = editorFrontmatter({
    length: source.length,
    read: (from, to) => source.slice(from, to),
  });
  const descriptors: LivePreviewDescriptor[] = [];
  const seen = new Set<string>();
  const callouts = calloutSourceIndex(state.doc, tree);
  const footnotes = state.facet(footnoteBodyProjectionEnabled)
    ? footnoteContext(state)
    : null;
  const admittedParagraphs = new Set<string>();
  for (const definition of footnotes?.definitions ?? []) {
    for (const row of definition.rows) {
      const paragraph = row.paragraph;
      if (
        paragraph &&
        definition.rows
          .filter(
            (part) =>
              part.paragraph?.from === paragraph.from &&
              part.paragraph.to === paragraph.to,
          )
          .every((part) => part.editable)
      )
        admittedParagraphs.add(`${paragraph.from}:${paragraph.to}`);
    }
  }
  const rawHtmlRanges = inlineHtmlElementRanges(
    (inlineRoot ?? tree.topNode) as SyntaxNodeLike,
    source,
  );
  const html = htmlSourceModel(state.doc, tree);
  const rawHtmlOwners = [...rawHtmlRanges, ...html.blocks];
  const shorthand = ({ from, to }: LivePreviewRange) =>
    shorthandRangeAt(state.doc, tree, from, to);
  for (const range of fixedTabRanges(state.doc, tree)) {
    if (
      (!inlineRoot ||
        (inlineRoot.from <= range.from && range.to <= inlineRoot.to)) &&
      options.visibleRanges.some(
        (visible) => visible.from < range.to && range.from < visible.to,
      )
    ) {
      pushDescriptor(descriptors, seen, {
        kind: "style",
        ...range,
        className: FIXED_TAB_CLASS,
      });
    }
  }
  const inlineOwners = new Map<
    string,
    {
      from: number;
      to: number;
      kind: string;
      body: LivePreviewRange;
      markers: LivePreviewRange[];
      sourceStyles?: StyleDescriptor[];
      entities?: Extract<LivePreviewDescriptor, { kind: "replace" }>[];
    }
  >();
  const registerInline = (
    node: SyntaxNodeLike,
    body: LivePreviewRange,
    markers: LivePreviewRange[],
    className: string,
    trimWhitespace = true,
    sourceStyles?: StyleDescriptor[],
  ): void => {
    inlineOwners.set(`${node.name}:${node.from}:${node.to}`, {
      from: node.from,
      to: node.to,
      kind: node.name,
      body,
      markers,
      sourceStyles,
    });
    if (trimWhitespace)
      pushSemanticStyle(
        descriptors,
        seen,
        source,
        body.from,
        body.to,
        className,
      );
    else
      pushDescriptor(descriptors, seen, { kind: "style", ...body, className });
  };

  const registerHtml = (element: HtmlSourceElement): void => {
    const { from, to, tag, opening, closing, children } = element;
    const body = { from: opening.to, to: closing.from };
    inlineOwners.set(`HTML:${from}:${to}`, {
      from,
      to,
      kind: "HTML",
      body,
      markers: [opening, closing],
      entities: children.flatMap((child) =>
        child.kind === "text" &&
        child.value !== source.slice(child.from, child.to)
          ? [
              {
                kind: "replace",
                from: child.from,
                to: child.to,
                text: child.value,
              },
            ]
          : [],
      ),
    });
    if (body.from < body.to) {
      pushDescriptor(descriptors, seen, {
        kind: "style",
        ...body,
        tagName: tag,
        className:
          tag === "mark"
            ? "paraflow-live-highlight"
            : "paraflow-live-html-inline",
      });
    }
    for (const child of children) {
      if (child.kind === "element") registerHtml(child);
    }
  };
  for (const element of html.inline) {
    if (
      (!inlineRoot ||
        (inlineRoot.from <= element.from && element.to <= inlineRoot.to)) &&
      options.visibleRanges.some(
        (visible) => element.from < visible.to && visible.from < element.to,
      ) &&
      calloutBodyAllowsRange(callouts, element)
    )
      registerHtml(element);
  }

  const registerWiki = (token: WikiLinkToken): void => {
    const { from, to } = token;
    const map = wikiDisplayMap(source, token, { decodeEntities: false });
    if (!isWikiEndpointActive(from, to, options.selections)) {
      pushDescriptor(descriptors, seen, {
        kind: "wiki",
        from,
        to,
        map,
      });
      return;
    }
    const open = from + 2;
    const close = to - 2;
    const separator = token.alias === undefined ? close : map.source.from - 1;
    const separatorStart =
      inlineRoot?.name === "TableCell" &&
      separator < close &&
      source[separator - 1] === "\\"
        ? separator - 1
        : separator;
    const marks = [
      sourceStyle({ from, to: open }),
      sourceStyle({ from: close, to }),
    ];
    if (separator < close) {
      marks.push(
        sourceStyle({ from: open, to: separatorStart }, wikiTargetClass),
        sourceStyle({ from: separatorStart, to: separator + 1 }),
        sourceStyle({ from: separator + 1, to: close }, "paraflow-live-link"),
      );
      for (const piece of map.pieces) {
        if (!piece.linear)
          marks.push(sourceStyle({ from: piece.from, to: piece.from + 1 }));
      }
    } else {
      marks.push(sourceStyle(map.source, "paraflow-live-link"));
      if (open < map.source.from)
        marks.push(
          sourceStyle(
            { from: open, to: map.source.from },
            SOURCE_DESTINATION_CLASS,
          ),
        );
      if (map.source.to < close)
        marks.push(
          sourceStyle(
            { from: map.source.to, to: close },
            SOURCE_DESTINATION_CLASS,
          ),
        );
    }
    for (const mark of marks) pushDescriptor(descriptors, seen, mark);
  };

  const registerEscapedWiki = (
    node: SyntaxNodeLike,
    inCalloutBody: boolean,
  ): void => {
    const excluded = [
      ...nestedRanges(node, wikiExcludedNodeNames),
      ...rawHtmlOwners,
      ...(inCalloutBody ? nestedRanges(node, mathNodeNames) : []),
    ];
    const links = nestedNodes(node, linkNodeNames);
    for (const token of parseWikiLinks(source.slice(node.from, node.to))) {
      const from = node.from + token.from;
      const to = node.from + token.to;
      const tokenSource = source.slice(from, to);
      if (!/\\[\\*_`<>&~]/.test(tokenSource)) continue;
      if (
        !calloutBodyAllowsRange(callouts, { from, to }) ||
        excluded.some((range) => intersects({ from, to }, range)) ||
        links.some(
          (link) =>
            link.from <= from &&
            link.to >= to &&
            (link.from !== from + 1 || link.to !== to - 1),
        )
      ) {
        continue;
      }
      registerWiki({ ...token, from, to });
    }
  };

  for (const visible of options.visibleRanges) {
    tree.iterate({
      from: visible.from,
      to: visible.to,
      enter(reference) {
        const node = reference.node as SyntaxNodeLike;
        if (metadata?.closed && node.to <= metadata.to) return false;
        if (
          inlineRoot &&
          (node.from < inlineRoot.from || node.to > inlineRoot.to)
        )
          return;
        if (
          inlineRoot &&
          (node.to <= inlineRoot.from || node.from >= inlineRoot.to)
        )
          return false;
        if (node.name === "Blockquote") {
          const callout = calloutForQuote(callouts, node.from);
          if (callout && !callout.header) return false;
        }
        let inCalloutBody = false;
        for (
          let parent = reference.node.parent;
          parent;
          parent = parent.parent
        ) {
          if (
            parent.name === "Blockquote" &&
            calloutForQuote(callouts, parent.from)
          ) {
            inCalloutBody = true;
            break;
          }
        }
        if (
          inCalloutBody &&
          (node.name === "FootnoteDefinition" ||
            /^(?:ATX|Setext)Heading[1-6]$/.test(node.name))
        )
          return false;
        // A shared Paragraph can contain the reserved header and admitted body spans.
        if (
          node.name !== "Paragraph" &&
          /^(?:Emphasis|StrongEmphasis|Strikethrough|Highlight|InlineCode|Link|Image)$/.test(
            node.name,
          ) &&
          !calloutBodyAllowsRange(callouts, node)
        )
          return false;
        if (mathNodeNames.has(node.name)) return false;
        if (
          rawHtmlOwners.some(
            (range) => node.from >= range.from && node.to <= range.to,
          )
        ) {
          return false;
        }
        if (node.name === "FootnoteDefinition") {
          return footnotes?.definitions.some(
            (definition) =>
              definition.syntax.from === node.from &&
              definition.syntax.to === node.to,
          )
            ? undefined
            : false;
        }
        if (
          reference.node.parent?.name === "FootnoteDefinition" &&
          (node.name !== "Paragraph" ||
            !admittedParagraphs.has(`${node.from}:${node.to}`))
        )
          return false;
        if (isOpaqueNode(node, source)) return false;

        const heading = /^(?:ATX|Setext)Heading([1-6])$/.exec(node.name);
        if (heading) {
          if (
            !(
              state.facet(headingProjectionEnabled) &&
              (reference.node.parent?.name === "Document" ||
                (node.name.startsWith("Setext") &&
                  reference.node.parent?.name === "Blockquote"))
            ) &&
            !isActive(node.from, node.to, options.selections)
          ) {
            const marks = childNodes(node, "HeaderMark");
            const firstMark = marks[0];
            const lastMark = marks.at(-1);
            if (firstMark && lastMark) {
              const styleFrom = node.name.startsWith("ATX")
                ? firstMark.to
                : node.from;
              const styleTo =
                marks.length > 1 || node.name.startsWith("Setext")
                  ? lastMark.from
                  : node.to;
              pushSemanticStyle(
                descriptors,
                seen,
                source,
                styleFrom,
                styleTo,
                `paraflow-live-heading-${heading[1]}`,
              );
            }
            for (const mark of marks) {
              let to = mark.to;
              if (node.name.startsWith("ATX")) {
                while (source[to] === " " || source[to] === "\t") to += 1;
              }
              pushDescriptor(descriptors, seen, {
                kind: "hide",
                from: mark.from,
                to,
              });
            }
          }
          registerEscapedWiki(node, inCalloutBody);
          return;
        }

        if (node.name === "Paragraph" || node.name === "TableCell") {
          registerEscapedWiki(node, inCalloutBody);
          return;
        }

        if (node.name === "Escape") {
          if (!calloutBodyAllowsRange(callouts, node)) return false;
          const delimiter = { from: node.from, to: node.from + 1 };
          if (inlineRoot) {
            if (isActive(node.from, node.to, options.selections))
              pushDescriptor(descriptors, seen, sourceStyle(delimiter));
          } else {
            inlineOwners.set(`Escape:${node.from}:${node.to}`, {
              from: node.from,
              to: node.to,
              kind: "Escape",
              body: { from: delimiter.to, to: node.to },
              markers: [delimiter],
            });
          }
          return false;
        }

        if (
          node.name === "HTMLTag" &&
          /^<br[ \t]*\/?[ \t]*>$/i.test(source.slice(node.from, node.to)) &&
          calloutBodyAllowsRange(callouts, node)
        ) {
          if (
            state.facet(editorContentOptions).htmlBreakMarkersEnabled ||
            isActive(node.from, node.to, options.selections)
          )
            pushDescriptor(
              descriptors,
              seen,
              sourceStyle(node, "paraflow-html-break-marker"),
            );
          else
            pushDescriptor(descriptors, seen, {
              kind: "hide",
              from: node.from,
              to: node.to,
            });
          return false;
        }

        if (node.name === "Highlight") {
          const range = shorthand(node);
          if (range)
            registerInline(
              node,
              range.body,
              [...range.markers],
              "paraflow-live-highlight",
            );
          return;
        }

        if (node.name === "Subscript" || node.name === "Superscript") {
          if (
            node.name === "Subscript"
              ? !blockDisplay.subscript
              : !blockDisplay.superscript
          )
            return false;
          const range = shorthand(node);
          if (range)
            registerInline(
              node,
              range.body,
              [...range.markers],
              `paraflow-live-${range.kind}`,
              false,
            );
          return false;
        }

        if (node.name === "TildeChainStrikethrough") {
          const range = shorthand(node);
          if (range)
            registerInline(
              node,
              range.body,
              [...range.markers],
              "paraflow-live-strike",
            );
          return;
        }

        if (
          node.name === "Emphasis" ||
          node.name === "StrongEmphasis" ||
          node.name === "Strikethrough"
        ) {
          const marks = childNodes(
            node,
            node.name === "Strikethrough"
              ? "StrikethroughMark"
              : "EmphasisMark",
          );
          const firstMark = marks[0];
          const lastMark = marks.at(-1);
          if (firstMark && lastMark) {
            registerInline(
              node,
              { from: firstMark.to, to: lastMark.from },
              marks.map(({ from, to }) => ({ from, to })),
              node.name === "StrongEmphasis"
                ? "paraflow-live-strong"
                : node.name === "Strikethrough"
                  ? "paraflow-live-strike"
                  : "paraflow-live-emphasis",
            );
          }
          return;
        }

        if (node.name === "InlineCode") {
          const marks = childNodes(node, "CodeMark");
          const firstMark = marks[0];
          const lastMark = marks.at(-1);
          if (firstMark && lastMark) {
            registerInline(
              node,
              { from: firstMark.to, to: lastMark.from },
              marks.map(({ from, to }) => ({ from, to })),
              "paraflow-live-inline-code",
            );
          }
          return false;
        }

        if (node.name === "Image") {
          const matches = (range: LivePreviewRange) =>
            range.from === node.from && range.to === node.to;
          const owned = state.facet(imageOwnedRanges).some(matches);
          const marks = childNodes(node, "LinkMark");
          const url = childNodes(node, "URL")[0];
          if (!url) {
            const cell = inlineRoot?.name === "TableCell";
            const wiki = parseWikiImageEmbed(
              source.slice(node.from, node.to),
              node.from,
              cell,
            );
            if (
              !wiki ||
              owned ||
              inCalloutBody ||
              isActive(node.from, node.to, options.selections)
            )
              return false;
            const decision = state
              .facet(imageResolutionDecisions)
              .find((value) => matches(value.syntax));
            const uri = decision
              ? decision.uri
              : dependencies.imageUri(wiki.path, "wiki");
            if (uri !== undefined)
              pushDescriptor(descriptors, seen, {
                kind: "image",
                from: node.from,
                to: node.to,
                uri,
                path: wiki.path,
                alt: wiki.alt,
                ...(wiki.width === undefined ? {} : { width: wiki.width }),
              });
            return false;
          }
          if (marks.length < 2) return false;
          const title = childNodes(node, "LinkTitle")[0];
          const from = owned ? state.doc.lineAt(node.from).from : node.from;
          const to = owned ? state.doc.lineAt(node.to).to : node.to;
          if (isActive(from, to, options.selections)) {
            const styles = markdownLinkSourceStyles(source, marks, url, title);
            for (const escape of nestedRanges(node, escapeNodeNames))
              styles.push(
                sourceStyle({ from: escape.from, to: escape.from + 1 }),
              );
            for (const style of styles)
              pushDescriptor(descriptors, seen, style);
            return false;
          }
          if (owned || inCalloutBody) return false;
          const decision = state
            .facet(imageResolutionDecisions)
            .find((value) => matches(value.syntax));
          const uri = decision
            ? decision.uri
            : dependencies.imageUri(source.slice(url.from, url.to));
          if (uri !== undefined) {
            pushDescriptor(descriptors, seen, {
              kind: "image",
              from: node.from,
              to: node.to,
              uri,
              path: source.slice(url.from, url.to),
              alt: source.slice(marks[0].to, marks[1].from),
            });
          }
          return false;
        }

        if (
          node.name === "Autolink" &&
          isActive(node.from, node.to, options.selections)
        ) {
          for (const style of markdownLinkSourceStyles(
            source,
            childNodes(node, "LinkMark"),
            childNodes(node, "URL")[0],
          ))
            pushDescriptor(descriptors, seen, style);
          return false;
        }

        if (node.name === "Link") {
          const wikiFrom = node.from - 1;
          const wikiTo = node.to + 1;
          if (
            wikiFrom >= 0 &&
            wikiTo <= source.length &&
            source.slice(wikiFrom, wikiFrom + 2) === "[[" &&
            source.slice(wikiTo - 2, wikiTo) === "]]"
          ) {
            if (source[wikiFrom - 1] === "!") return false;
            const tokens = parseWikiLinks(source.slice(wikiFrom, wikiTo));
            const token = tokens[0];
            if (token?.from === 0 && token.to === wikiTo - wikiFrom)
              registerWiki({ ...token, from: wikiFrom, to: wikiTo });
            return false;
          }

          const linkSource = source.slice(node.from, node.to);
          if (linkSource.startsWith("[^")) {
            return false;
          }
          const url = childNodes(node, "URL")[0];
          if (url !== undefined) {
            const marks = childNodes(node, "LinkMark");
            registerInline(
              node,
              { from: marks[0].to, to: marks[1].from },
              [
                { from: marks[0].from, to: marks[0].to },
                { from: marks[1].from, to: node.to },
              ],
              "paraflow-live-link",
              true,
              markdownLinkSourceStyles(
                source,
                marks,
                url,
                childNodes(node, "LinkTitle")[0],
              ),
            );
          } else {
            const link = sourceLinkAt(
              buildSourceLinkIndex(state.doc, tree),
              node.from,
            );
            if (
              link?.kind === "reference" &&
              link.from === node.from &&
              link.to === node.to
            ) {
              // The viewport can collapse syntax only within a physical line.
              const markers =
                link.to <= state.doc.lineAt(link.label.to).to
                  ? [
                      { from: link.from, to: link.label.from },
                      { from: link.label.to, to: link.to },
                    ]
                  : [];
              registerInline(node, link.label, markers, "paraflow-live-link");
            }
          }
          return;
        }
      },
    });
  }

  const owners = [...inlineOwners.values()];
  // Contiguous *** delimiters form one editable construct, unlike nested formatting with text between.
  for (const outer of owners) {
    if (outer.kind !== "Emphasis" && outer.kind !== "StrongEmphasis") continue;
    const inner = owners.find(
      (item) =>
        item.kind ===
          (outer.kind === "Emphasis" ? "StrongEmphasis" : "Emphasis") &&
        item.from === outer.body.from &&
        item.to === outer.body.to,
    );
    if (inner) {
      outer.body = inner.body;
      outer.markers.push(...inner.markers);
      owners.splice(owners.indexOf(inner), 1);
    }
  }
  const active = new Set<(typeof owners)[number]>();
  if (frozenInlineRanges !== undefined) {
    for (const owner of owners) {
      if (
        frozenInlineRanges.some(
          (range) => range.from === owner.from && range.to === owner.to,
        )
      )
        active.add(owner);
    }
  } else {
    for (const selection of options.selections) {
      for (const position of [selection.from, selection.to]) {
        const owner = owners
          .filter((item) => item.from <= position && position <= item.to)
          .sort(
            (left, right) =>
              left.to - left.from - (right.to - right.from) ||
              right.from - left.from,
          )[0];
        if (
          owner &&
          (selection.from === selection.to ||
            (owner.body.from <= position && position <= owner.body.to))
        ) {
          active.add(owner);
          if (selection.from === selection.to && shorthand(owner)) {
            for (const neighbor of owners) {
              if (
                shorthand(neighbor) &&
                ((owner.from === position && neighbor.to === position) ||
                  (owner.to === position && neighbor.from === position))
              )
                active.add(neighbor);
            }
          }
        }
      }
    }
  }
  for (const owner of owners) {
    if (active.has(owner)) {
      for (const style of owner.sourceStyles ??
        owner.markers.map((range) => sourceStyle(range)))
        pushDescriptor(descriptors, seen, style);
      continue;
    }
    for (const range of owner.markers)
      pushDescriptor(descriptors, seen, { kind: "hide", ...range });
    for (const entity of owner.entities ?? [])
      pushDescriptor(descriptors, seen, entity);
  }
  return {
    descriptors: descriptors.sort(
      (left, right) =>
        left.from - right.from ||
        left.to - right.to ||
        left.kind.localeCompare(right.kind),
    ),
    activeInlineRanges: [...active].map(({ from, to }) => ({ from, to })),
  };
}

export function describeInlinePreview(
  state: EditorState,
  tree: Tree,
  root: SyntaxNode,
  selections: readonly LivePreviewRange[],
  dependencies: LivePreviewDependencies,
): LivePreviewDescriptor[] {
  const source = documentText(state.doc);
  const rawHtml = inlineHtmlElementRanges(root, source);
  const images = nestedRanges(root, new Set(["Image"]));
  const math = markdownMathModel(state, tree);
  const { descriptors } = describeState(
    state, tree, { visibleRanges: [root], selections }, dependencies, undefined, root,
  );
  for (let i = firstMathEndingAtOrAfter(math, root.from); i < math.expressions.length; i++) {
    const { syntax, display } = math.expressions[i];
    if (syntax.from >= root.to) break;
    if (
      syntax.from < root.from || syntax.to > root.to ||
      isActive(syntax.from, syntax.to, selections) ||
      [...rawHtml, ...images].some(range => range.from <= syntax.from && syntax.to <= range.to)
    ) continue;
    const render = mathRenders(state, math)[i];
    descriptors.push({ kind: "math", ...syntax, source: render.source, display, render });
  }
  return descriptors.sort((left, right) => left.from - right.from || left.to - right.to);
}

export function describeLivePreview(
  source: string,
  options: LivePreviewDescriptionOptions,
  dependencies: LivePreviewDependencies = emptyImageDependencies,
): LivePreviewDescriptor[] {
  const state = EditorState.create({ doc: source });
  const tree = createMathMarkdownSupport().language.parser.parse(
    documentText(state.doc),
  );
  return describeState(state, tree, options, dependencies).descriptors;
}

const wikiPointerHits = new WeakMap<Node, WikiSourcePointerHit>();

export function wikiSourcePointerHit(node: Node): WikiSourcePointerHit | null {
  return wikiPointerHits.get(node) ?? null;
}

class LivePreviewWidget extends WidgetType {
  constructor(readonly descriptor: WidgetDescriptor) {
    super();
  }

  eq(other: WidgetType): boolean {
    if (!(other instanceof LivePreviewWidget)) return false;
    const left = this.descriptor;
    const right = other.descriptor;
    if (left.kind !== right.kind) return false;
    switch (left.kind) {
      case "wiki":
        return (
          right.kind === "wiki" &&
          left.from === right.from &&
          left.to === right.to &&
          left.map.text === right.map.text &&
          left.map.source.from === right.map.source.from &&
          left.map.source.to === right.map.source.to &&
          left.map.pieces.length === right.map.pieces.length &&
          left.map.pieces.every((piece, index) => {
            const other = right.map.pieces[index];
            return (
              piece.from === other.from &&
              piece.to === other.to &&
              piece.start === other.start &&
              piece.end === other.end &&
              piece.linear === other.linear
            );
          })
        );
      case "replace":
        return right.kind === "replace" && left.text === right.text;
      case "image":
        return (
          right.kind === "image" &&
          left.uri === right.uri &&
          left.alt === right.alt &&
          left.width === right.width
        );
      case "math":
        return (
          right.kind === "math" &&
          left.render === right.render &&
          left.source === right.source &&
          left.display === right.display
        );
    }
  }

  toDOM(view: EditorView): HTMLElement {
    const document = view.dom.ownerDocument;
    if (document === null) {
      throw new Error("LIVE_PREVIEW_DOCUMENT_MISSING");
    }
    return createLivePreviewDOM(document, this.descriptor);
  }

  ignoreEvent(): boolean {
    return this.descriptor.kind !== "wiki";
  }

  destroy(dom: HTMLElement): void {
    if (this.descriptor.kind === "wiki") {
      wikiPointerHits.delete(dom);
      if (dom.firstChild) wikiPointerHits.delete(dom.firstChild);
    }
    dom.querySelector("img")?.removeAttribute("src");
    dom.replaceChildren();
  }
}

export function createLivePreviewDOM(
  document: Document,
  descriptor: WidgetDescriptor,
): HTMLElement {
  const container = document.createElement("span");
  container.className = `paraflow-live-${descriptor.kind}`;
  switch (descriptor.kind) {
    case "wiki": {
      const text = document.createTextNode(descriptor.map.text);
      container.append(text);
      if (descriptor.map.text.length) {
        const hit = { text, map: descriptor.map };
        wikiPointerHits.set(container, hit);
        wikiPointerHits.set(text, hit);
      }
      break;
    }
    case "replace":
      container.textContent = descriptor.text;
      break;
    case "image": {
      const image = document.createElement("img");
      image.src = descriptor.uri;
      image.dataset.paraflowPath = descriptor.path;
      image.alt = descriptor.alt;
      if (descriptor.width !== undefined) image.width = descriptor.width;
      container.append(image);
      break;
    }
    case "math":
      container.innerHTML = descriptor.render?.html ?? renderMath(
        descriptor.source,
        descriptor.display,
      ).html;
      break;
  }
  return container;
}

export function createLivePreviewWidget(
  descriptor: WidgetDescriptor,
): WidgetType {
  return new LivePreviewWidget(descriptor);
}

function decorationsFromDescriptors(
  descriptors: readonly LivePreviewDescriptor[],
): DecorationSet {
  return Decoration.set(
    descriptors.map((descriptor) => {
      if (descriptor.kind === "hide") {
        return Decoration.replace({}).range(descriptor.from, descriptor.to);
      }
      if (descriptor.kind === "style") {
        return Decoration.mark({
          class: descriptor.className,
          tagName: descriptor.tagName,
        }).range(descriptor.from, descriptor.to);
      }
      return Decoration.replace({
        widget: createLivePreviewWidget(descriptor),
      }).range(descriptor.from, descriptor.to);
    }),
    true,
  );
}

function selectionRanges(state: EditorState): LivePreviewRange[] {
  return state.selection.ranges.map(({ from, to }) => ({ from, to }));
}

function viewportDecorationSet(
  state: EditorState,
  visibleRanges: readonly LivePreviewRange[],
  dependencies: LivePreviewDependencies,
  frozenInlineRanges?: readonly LivePreviewRange[],
): { decorations: DecorationSet; activeInlineRanges: LivePreviewRange[] } {
  const { descriptors, activeInlineRanges } = describeState(
    state,
    syntaxTree(state),
    { visibleRanges, selections: selectionRanges(state) },
    dependencies,
    frozenInlineRanges,
  );
  return {
    decorations: decorationsFromDescriptors(descriptors),
    activeInlineRanges,
  };
}

export function livePreviewUpdateRequiresRebuild(
  update: Pick<ViewUpdate, "docChanged" | "viewportChanged" | "selectionSet">,
): boolean {
  return update.docChanged || update.selectionSet;
}

export function livePreviewExtension(
  dependencies: LivePreviewDependencies,
): Extension {
  return [
    createInlineRevealPointerExtension(),
    htmlBlockPresentation,
    createWikiSourcePointerExtension({ wikiAt: wikiSourcePointerHit }),
    EditorView.theme({
      [`.${FIXED_TAB_CLASS}`]: FIXED_TAB_STYLE,
      ...SHORTHAND_STYLES,
      ".paraflow-live-heading-1": {
        fontSize: EDITOR_TYPOGRAPHY.headingSizes[0],
        fontWeight: "700",
        lineHeight: "1.3",
      },
      ".paraflow-live-heading-2": {
        fontSize: EDITOR_TYPOGRAPHY.headingSizes[1],
        fontWeight: "700",
        lineHeight: "1.3",
      },
      ".paraflow-live-heading-3": {
        fontSize: EDITOR_TYPOGRAPHY.headingSizes[2],
        fontWeight: "700",
        lineHeight: "1.3",
      },
      ".paraflow-live-heading-4": {
        fontSize: EDITOR_TYPOGRAPHY.headingSizes[3],
        fontWeight: "700",
        lineHeight: "1.3",
      },
      ".paraflow-live-heading-5": {
        fontSize: EDITOR_TYPOGRAPHY.headingSizes[4],
        fontWeight: "700",
        lineHeight: "1.3",
      },
      ".paraflow-live-heading-6": {
        fontSize: EDITOR_TYPOGRAPHY.headingSizes[5],
        fontWeight: "700",
        lineHeight: "1.3",
      },
      ".paraflow-live-strong": { fontWeight: "700" },
      ".paraflow-live-emphasis": { fontStyle: "italic" },
      ".paraflow-live-strike": { textDecoration: "line-through" },
      ".paraflow-live-inline-code": {
        backgroundColor: "rgba(127, 127, 127, 0.18)",
        borderRadius: "3px",
        fontFamily: `var(--paraflow-code-font, ${CODE_FONT_FAMILY})`,
        padding: "0 2px",
      },
      ".paraflow-live-link, .paraflow-live-wiki": {
        color: "var(--paraflow-source-link, LinkText)",
        textDecoration: "underline",
        textUnderlineOffset: "2px",
      },
      [`.${SOURCE_DELIMITER_CLASS}`]: { color: SOURCE_DELIMITER_COLOR },
      [`.${wikiTargetClass}`]: { color: SOURCE_DELIMITER_COLOR },
      [`.${SOURCE_DESTINATION_CLASS}`]: {
        color:
          "color-mix(in srgb, var(--paraflow-source-link, LinkText) 65%, var(--paraflow-foreground, CanvasText))",
        textDecoration: "underline",
        textUnderlineOffset: "2px",
      },
      [`.${SOURCE_TITLE_CLASS}`]: {
        color:
          "color-mix(in srgb, var(--paraflow-foreground, CanvasText) 75%, var(--paraflow-background, Canvas))",
      },
      ":is(.paraflow-live-link, .paraflow-live-wiki):hover": {
        cursor: "pointer",
        textDecorationThickness: "2px",
      },
      ".paraflow-live-image img": { maxWidth: "100%", height: "auto" },
    }),
    ViewPlugin.fromClass(
      class {
        decorations: DecorationSet;
        activeInlineRanges: LivePreviewRange[];
        frozenInlineRanges: LivePreviewRange[] = [];
        pointerHeld: boolean;

        constructor(view: EditorView) {
          const projection = viewportDecorationSet(
            view.state,
            view.visibleRanges,
            dependencies,
          );
          this.decorations = projection.decorations;
          this.activeInlineRanges = projection.activeInlineRanges;
          this.pointerHeld = view.state.field(inlineRevealPointerHeld);
        }

        update(update: ViewUpdate): void {
          const pointerHeld = update.state.field(inlineRevealPointerHeld);
          const viewportOnly = update.viewportChanged && !update.docChanged && !update.selectionSet;
          if (viewportOnly) {
            const projection = viewportDecorationSet(
              update.view.state,
              update.view.visibleRanges,
              dependencies,
              pointerHeld ? this.frozenInlineRanges : undefined,
            );
            const additions: ReturnType<Decoration["range"]>[] = [];
            projection.decorations.between(0, update.state.doc.length, (from, to, value) => {
              additions.push(value.range(from, to));
            });
            this.decorations = this.decorations.update({
              filter: (from, to) => update.view.visibleRanges.some(range => from < range.to && to > range.from),
              add: additions,
            });
            this.activeInlineRanges = [...this.activeInlineRanges, ...projection.activeInlineRanges];
            this.pointerHeld = pointerHeld;
            return;
          }
          if (
            !livePreviewUpdateRequiresRebuild(update) &&
            syntaxTree(update.startState) === syntaxTree(update.state) &&
            update.startState.facet(editorBlockDisplay) ===
              update.state.facet(editorBlockDisplay) &&
            update.startState.facet(imageOwnedRanges) ===
              update.state.facet(imageOwnedRanges) &&
            update.startState.facet(imageResolutionDecisions) ===
              update.state.facet(imageResolutionDecisions) &&
            pointerHeld === this.pointerHeld &&
            update.startState.facet(editorContentOptions)
              .htmlBreakMarkersEnabled ===
              update.state.facet(editorContentOptions).htmlBreakMarkersEnabled
          )
            return;
          if (pointerHeld && !this.pointerHeld)
            this.frozenInlineRanges = this.activeInlineRanges;
          this.pointerHeld = pointerHeld;
          const projection = viewportDecorationSet(
            update.view.state,
            update.view.visibleRanges,
            dependencies,
            pointerHeld ? this.frozenInlineRanges : undefined,
          );
          this.decorations = projection.decorations;
          this.activeInlineRanges = projection.activeInlineRanges;
        }
      },
      { decorations: (value) => value.decorations },
    ),
  ];
}
