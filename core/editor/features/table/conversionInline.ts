import type { Parser, SyntaxNode } from "@lezer/common";
import { decodeString } from "micromark-util-decode-string";
import { shorthandBody } from "../../../markdown/shorthand";
import { parseWikiLinks } from "../../../preview/wikiLinks";
import {
  resolveMarkdownTarget,
  type ResourceContext,
} from "../../../preview/resourceResolver";
import type { HtmlContentNode } from "./htmlContent";

type Mark = "strong" | "em" | "s" | "code" | "sub" | "sup";
interface Link {
  href: string;
  title: string | null;
}
export interface ConversionRun {
  kind: "text" | "br";
  text: string;
  marks: readonly Mark[];
  link: Link | null;
}
export class ConversionRejection {
  constructor(readonly reason: string) {}
}
export function rejectConversion(reason: string): never {
  throw new ConversionRejection(reason);
}
const markOrder: readonly Mark[] = ["strong", "em", "s", "code", "sub", "sup"];
const markAlias: Readonly<Record<string, Mark>> = {
  strong: "strong",
  b: "strong",
  em: "em",
  i: "em",
  s: "s",
  del: "s",
  strike: "s",
  code: "code",
  sub: "sub",
  sup: "sup",
};
function withMark(marks: readonly Mark[], mark: Mark): readonly Mark[] {
  return markOrder.filter((value) => value === mark || marks.includes(value));
}
function sameLink(a: Link | null, b: Link | null): boolean {
  return a === b || !!(a && b && a.href === b.href && a.title === b.title);
}
function append(runs: ConversionRun[], run: ConversionRun): void {
  if (run.kind === "text" && !run.text) return;
  const previous = runs.at(-1);
  if (
    run.kind === "text" &&
    previous?.kind === "text" &&
    run.marks.join() === previous.marks.join() &&
    sameLink(run.link, previous.link)
  )
    previous.text += run.text;
  else runs.push(run);
}
function link(
  href: string,
  title: string | null,
  resources: ResourceContext,
): Link {
  if (resolveMarkdownTarget(href, resources).kind === "blocked")
    rejectConversion("The link destination is not admitted.");
  return { href, title };
}
function children(node: SyntaxNode): SyntaxNode[] {
  const result: SyntaxNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling)
    result.push(child);
  return result;
}
const referenceLabel = (value: string) =>
  value
    .replace(/[\t\n\r ]+/g, " ")
    .replace(/^ | $/g, "")
    .toLowerCase()
    .toUpperCase();
interface ConversionReferences {
  links: ReadonlySet<string>;
  footnotes: ReadonlySet<string>;
}
export function markdownConversionRuns(
  root: SyntaxNode,
  source: string,
  resources: ResourceContext,
  references: ConversionReferences,
  parser: Parser,
  hasScript: (from: number, to: number) => boolean,
): ConversionRun[] {
  const runs: ConversionRun[] = [];
  const slice = (node: { from: number; to: number }) =>
    source.slice(node.from, node.to);
  const reference = (node: SyntaxNode) => {
    const label = node.getChild("LinkLabel"),
      markers = node.getChildren("LinkMark");
    const value = label ? source.slice(label.from + 1, label.to - 1) : "";
    return referenceLabel(
      value || source.slice(markers[0].to, markers[1].from),
    );
  };
  // Wiki syntax is interpreted by the existing projection outside Lezer's Link nodes.
  const excluded: { from: number; to: number }[] = [],
    escapes: { from: number; to: number }[] = [];
  const literalBrackets = new Set<number>();
  root.cursor().iterate((ref) => {
    if (ref.name === "Escape") {
      escapes.push({ from: ref.from, to: ref.to });
      return false;
    }
    if (/^(?:InlineCode|URL|LinkTitle|Autolink)$/.test(ref.name)) {
      excluded.push({ from: ref.from, to: ref.to });
      return false;
    }
    if (ref.name === "Link" || ref.name === "Image") {
      const markers = ref.node.getChildren("LinkMark");
      const label = ref.node.getChild("LinkLabel");
      const labels = [source.slice(markers[0].to, markers[1].from)];
      if (label) labels.push(source.slice(label.from + 1, label.to - 1));
      if (
        labels.some((value, index) => {
          if (ref.name === "Image" && index === 0) {
            // GFM's image-label footnote path normalizes before removing ^.
            const identifier = referenceLabel(value);
            return (
              identifier.startsWith("^") &&
              references.footnotes.has(identifier.slice(1))
            );
          }
          return (
            value.startsWith("^") &&
            value.length <= 1000 &&
            !/[\t\r\n ]/.test(value) &&
            references.footnotes.has(referenceLabel(value.slice(1)))
          );
        })
      )
        rejectConversion("Footnotes cannot be converted losslessly.");
      const explicit = markers.some((marker) => slice(marker) === "(");
      if (ref.name === "Image" && explicit)
        rejectConversion("Images cannot be converted losslessly.");
      if (label || ref.name === "Image") {
        if (references.links.has(reference(ref.node)))
          rejectConversion("Reference links cannot be converted losslessly.");
        for (const position of [
          markers[0].to - 1,
          markers[1].from,
          ...(label ? [label.from, label.to - 1] : []),
        ])
          literalBrackets.add(position - root.from);
      }
    }
  });
  for (const token of parseWikiLinks(slice(root))) {
    const from = root.from + token.from,
      to = root.from + token.to;
    if (
      !excluded.some((range) => range.from < to && range.to > from) &&
      !escapes.some((range) => range.from <= from && range.to > from)
    )
      rejectConversion("Wiki links cannot be converted losslessly.");
  }
  if (literalBrackets.size) {
    // Unresolved reference/image brackets are literal. Expose their hidden inline
    // nodes in the whole cell so enclosing marks/links retain their real context.
    const fragmentOffsets: number[] = [];
    const body = slice(root)
      .split("")
      .map((character, index) => {
        fragmentOffsets.push(root.from + index);
        if (!literalBrackets.has(index)) return character;
        fragmentOffsets.push(root.from + index);
        return "\\" + character;
      })
      .join("");
    fragmentOffsets.push(root.to);
    const prefix = "| ";
    const fragment = `${prefix}${body} |\n| --- |`;
    const fragmentTree = parser.parse(fragment);
    const cell = fragmentTree.topNode
      .getChild("Table")!
      .getChild("TableHeader")!
      .getChild("TableCell")!;
    return markdownConversionRuns(
      cell,
      fragment,
      resources,
      references,
      parser,
      (from, to) =>
        hasScript(
          fragmentOffsets[from - prefix.length],
          fragmentOffsets[to - prefix.length],
        ),
    );
  }

  function walk(
    node: SyntaxNode,
    from: number,
    to: number,
    marks: readonly Mark[],
    target: Link | null,
  ): void {
    let at = from;
    for (const child of children(node)) {
      if (child.to <= from || child.from >= to) continue;
      if (child.from > at)
        append(runs, {
          kind: "text",
          text: source.slice(at, child.from),
          marks,
          link: target,
        });
      visit(child, marks, target);
      at = child.to;
    }
    if (at < to)
      append(runs, {
        kind: "text",
        text: source.slice(at, to),
        marks,
        link: target,
      });
  }
  function visit(
    node: SyntaxNode,
    marks: readonly Mark[],
    target: Link | null,
  ): void {
    const raw = slice(node);
    if (node.name === "Escape" || node.name === "Entity") {
      append(runs, {
        kind: "text",
        text: decodeString(raw),
        marks,
        link: target,
      });
    } else if (/^(?:StrongEmphasis|Emphasis|Strikethrough)$/.test(node.name)) {
      const parts = children(node),
        mark =
          node.name === "StrongEmphasis"
            ? "strong"
            : node.name === "Emphasis"
              ? "em"
              : "s";
      walk(
        node,
        parts[0].to,
        parts.at(-1)!.from,
        withMark(marks, mark),
        target,
      );
    } else if (node.name === "Subscript" || node.name === "Superscript") {
      const script = hasScript(node.from, node.to);
      append(runs, {
        kind: "text",
        text: script ? shorthandBody(raw.slice(1, -1)) : decodeString(raw),
        marks: script
          ? withMark(marks, node.name === "Subscript" ? "sub" : "sup")
          : marks,
        link: target,
      });
    } else if (node.name === "InlineCode") {
      const parts = node.getChildren("CodeMark");
      let value = source
        .slice(parts[0].to, parts.at(-1)!.from)
        .replace(/\r\n?|\n/g, " ")
        .replace(/\\\|/g, "|");
      if (value.startsWith(" ") && value.endsWith(" ") && /[^ ]/.test(value))
        value = value.slice(1, -1);
      if (!value) rejectConversion("Empty code cannot be represented.");
      append(runs, {
        kind: "text",
        text: value,
        marks: withMark(marks, "code"),
        link: target,
      });
    } else if (node.name === "HTMLTag" && /^<br[ \t]*\/?>$/i.test(raw)) {
      append(runs, { kind: "br", text: "", marks, link: target });
    } else if (node.name === "Link") {
      const markers = node.getChildren("LinkMark");
      const explicit = markers.some((marker) => slice(marker) === "(");
      const url = explicit ? node.getChild("URL") : null;
      if (explicit && !url)
        rejectConversion("The link destination is not admitted.");
      if (!url) {
        if (references.links.has(reference(node)))
          rejectConversion("Reference links cannot be converted losslessly.");
        append(runs, { kind: "text", text: "[", marks, link: target });
        walk(node, markers[0].to, markers[1].from, marks, target);
        append(runs, {
          kind: "text",
          text: decodeString(source.slice(markers[1].from, node.to)),
          marks,
          link: target,
        });
        return;
      }
      const urlSource = slice(url),
        title = node.getChild("LinkTitle");
      const href = decodeString(
        urlSource.startsWith("<") ? urlSource.slice(1, -1) : urlSource,
      );
      const value = link(
        href,
        title ? decodeString(slice(title).slice(1, -1)) : null,
        resources,
      );
      if (markers[0].to === markers[1].from)
        rejectConversion("Empty links cannot be represented.");
      walk(node, markers[0].to, markers[1].from, marks, value);
    } else if (node.name === "Autolink" || node.name === "URL") {
      const value =
        node.name === "Autolink" ? slice(node.getChild("URL")!) : raw;
      const href = /^www\./i.test(value)
        ? `http://${value}`
        : !/^[A-Za-z][\w+.-]*:/.test(value) && value.includes("@")
          ? `mailto:${value}`
          : value;
      append(runs, {
        kind: "text",
        text: value,
        marks,
        link: link(href, null, resources),
      });
    } else
      rejectConversion(`Markdown ${node.name} cannot be converted losslessly.`);
  }
  walk(root, root.from, root.to, [], null);
  return runs;
}

export function htmlConversionRuns(
  nodes: readonly HtmlContentNode[],
  resources: ResourceContext,
  onLoss?: (detail: string) => void,
): ConversionRun[] {
  const runs: ConversionRun[] = [];
  function visit(
    nodes: readonly HtmlContentNode[],
    marks: readonly Mark[],
    target: Link | null,
  ): boolean {
    let nonempty = false, afterParagraph = false;
    for (const node of nodes) {
      const paragraph = node.kind === "element" && node.tag === "p";
      // Match the single line break between adjacent flow and paragraph
      // blocks in the HTML cell editor, including text after </p>.
      if (nonempty && (paragraph || afterParagraph))
        append(runs, { kind: "br", text: "", marks, link: target });
      afterParagraph = paragraph;
      if (node.kind === "text") {
        append(runs, { kind: "text", text: node.value, marks, link: target });
        nonempty ||= node.value.length > 0;
        continue;
      }
      const omitted = node.attributes.filter(
        attr => node.tag !== "a" || !["href", "title"].includes(attr.name),
      );
      if (node.styles.length || omitted.length) {
        if (!onLoss) rejectConversion("Inline attributes or styles cannot be represented in Markdown.");
        onLoss([node.tag, ...omitted.map(a => a.name), ...node.styles.map(s => s.property)].join(" "));
      }
      const mark = Object.hasOwn(markAlias, node.tag)
        ? markAlias[node.tag]
        : undefined;
      if (node.tag === "br") {
        append(runs, { kind: "br", text: "", marks, link: target });
        nonempty = true;
      } else if (node.tag === "span")
        nonempty = visit(node.children, marks, target) || nonempty;
      else if (mark || node.tag === "a") {
        let nextTarget = target;
        if (node.tag === "a") {
          const href = node.attributes.find((attr) => attr.name === "href");
          if (!href) {
            if (!onLoss) rejectConversion("Links without destinations cannot be represented.");
            onLoss("a");
            nonempty = visit(node.children, marks, target) || nonempty;
            continue;
          }
          nextTarget = link(
            href.value,
            node.attributes.find((attr) => attr.name === "title")?.value ??
              null,
            resources,
          );
        }
        if (
          !visit(
            node.children,
            mark ? withMark(marks, mark) : marks,
            nextTarget,
          )
        ) {
          if (!onLoss) rejectConversion("Empty semantic markers cannot be represented in Markdown.");
          onLoss(node.tag);
        } else nonempty = true;
      } else {
        if (!onLoss) rejectConversion(`HTML ${node.tag} cannot be represented in Markdown.`);
        onLoss(node.tag);
        nonempty = visit(node.children, marks, target) || nonempty;
      }
    }
    return nonempty;
  }
  visit(nodes, [], null);
  return runs;
}

export function escapeConversionHtml(value: string): string {
  return value.replace(
    /[&<>"\r]/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "\r": "&#13;",
      })[character]!,
  );
}

type Wrapper = Mark | Link;
// Preserve contiguous marks/links across runs instead of generating adjacent delimiters.
function serializeRuns(
  runs: readonly ConversionRun[],
  markdown: boolean,
): string {
  const escape = markdown ? markdownText : escapeConversionHtml;
  function part(from: number, to: number, active: readonly Wrapper[]): string {
    let result = "";
    for (let index = from; index < to; ) {
      const run = runs[index];
      const candidates: Wrapper[] =
        run.link &&
        !active.some(
          (value) => typeof value !== "string" && sameLink(value, run.link),
        )
          ? [run.link]
          : run.marks.filter((mark) => !active.includes(mark));
      if (!candidates.length) {
        result += run.kind === "br" ? "<br>" : escape(run.text);
        index++;
        continue;
      }
      // The longest continuing mark belongs outside shorter marks. Fixed tag
      // order splits an enclosing emphasis into ambiguous adjacent delimiters.
      let wrapper = candidates[0],
        end = index + 1;
      for (const candidate of candidates) {
        if (candidate === "code" && candidates.length > 1) continue;
        let candidateEnd = index + 1;
        while (
          candidateEnd < to &&
          (typeof candidate === "string"
            ? runs[candidateEnd].marks.includes(candidate)
            : sameLink(runs[candidateEnd].link, candidate))
        )
          candidateEnd++;
        if (candidateEnd > end || wrapper === "code") {
          wrapper = candidate;
          end = candidateEnd;
        }
      }
      if (markdown && (wrapper === "sub" || wrapper === "sup")) {
        const segments = runs.slice(index, end);
        if (
          segments.some(
            (segment) =>
              segment.kind !== "text" ||
              /[\r\n]/.test(segment.text) ||
              segment.marks.some(
                (mark) => mark !== wrapper && !active.includes(mark),
              ),
          )
        )
          rejectConversion(
            `HTML ${wrapper} cannot be represented in Markdown.`,
          );
        const delimiter = wrapper === "sub" ? "~" : "^";
        const body = segments
          .map((segment) => segment.text)
          .join("")
          .replace(/[\\|~^ \t]/g, "\\$&");
        result += delimiter + body + delimiter;
      } else if (markdown && wrapper === "code") {
        const value = runs
          .slice(index, end)
          .map((run) => run.text)
          .join("");
        if (/[\r\n]/.test(value))
          rejectConversion(
            "Code newlines cannot be represented in a Markdown table.",
          );
        const delimiter = "`".repeat(
          Math.max(
            0,
            ...[...value.matchAll(/`+/g)].map((match) => match[0].length),
          ) + 1,
        );
        const padding =
          /^`|`$/.test(value) ||
          (value.startsWith(" ") && value.endsWith(" ") && /[^ ]/.test(value))
            ? " "
            : "";
        result +=
          delimiter +
          padding +
          value.replace(/\|/g, "\\|") +
          padding +
          delimiter;
      } else {
        const body = part(index, end, [...active, wrapper]);
        if (typeof wrapper !== "string") {
          result += markdown
            ? `[${body}](<${markdownText(wrapper.href)}> ${wrapper.title === null ? "" : `"${markdownText(wrapper.title)}"`})`
            : `<a href="${escapeConversionHtml(wrapper.href)}"${wrapper.title === null ? "" : ` title="${escapeConversionHtml(wrapper.title)}"`}>${body}</a>`;
        } else if (markdown) {
          const delimiter =
            wrapper === "strong" ? "**" : wrapper === "em" ? "*" : "~~";
          result += delimiter + body + delimiter;
        } else result += `<${wrapper}>${body}</${wrapper}>`;
      }
      index = end;
    }
    return result;
  }
  return part(0, runs.length, []);
}
// Entities retain significant whitespace and keep literal syntax from becoming marks,
// math, wiki links, automatic links, or table delimiters in the production grammar.
function markdownText(value: string): string {
  return value.replace(
    /[\t\r\n !"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~\x7f]/g,
    (character) => `&#${character.charCodeAt(0)};`,
  );
}
export const conversionRunsHtml = (runs: readonly ConversionRun[]) =>
  serializeRuns(runs, false);
export const conversionRunsMarkdown = (runs: readonly ConversionRun[]) =>
  serializeRuns(runs, true);
