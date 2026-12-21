import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { Language, LanguageSupport } from "@codemirror/language";
import { editorFrontmatter, type FrontmatterRange } from "./frontmatter";
import { tildeChainGrammar } from "./tildeGrammar";
import { highlightGrammar } from "./highlightGrammar";
import { obsidianCommentGrammar } from "./comments";
import { calloutCandidate, calloutHeaderPattern } from "./calloutHeader";
import {
  Parser,
  TreeFragment,
  type Input,
  type PartialParse,
  type Tree,
} from "@lezer/common";
import {
  TaskList,
  type BlockContext,
  type Element,
  type MarkdownConfig,
  type MarkdownParser,
  type InlineContext,
  type Line,
} from "@lezer/markdown";

interface Dependency {
  from: number;
  to: number;
  anchor: number;
  eof: boolean;
}
interface Frame {
  from: number;
  callout: "body" | "opaque" | null;
}
interface ParseFacts {
  metadata: FrontmatterRange | null;
  text: string;
  start: number;
  ranges: readonly { from: number; to: number }[];
  frames: Frame[];
  dependencies: Dependency[];
  compact: Map<number, { close: number; lineStart: number }>;
}
const contexts = new WeakMap<PartialParse, ParseFacts>();
const inputs = new WeakMap<Input, ParseFacts>();
const dependencies = new WeakMap<Tree, readonly Dependency[]>();
const metadataInputs = new WeakMap<Input, FrontmatterRange | null>();
const metadataTrees = new WeakMap<Tree, { to: number } | null>();
const inlineEnds = new WeakMap<InlineContext, number>();
let activeFacts: ParseFacts | null = null;

function absolute(facts: ParseFacts, position: number): number {
  for (let i = 1, end = facts.ranges[0].to; i < facts.ranges.length; i++) {
    if (position < end) break;
    const gap = facts.ranges[i].from - facts.ranges[i - 1].to;
    position += gap;
    end = facts.ranges[i].to;
  }
  return position;
}

function observe(cx: BlockContext, line: Line): void {
  const facts = contexts.get(cx)!;
  facts.frames.length = Math.min(facts.frames.length, cx.depth - 1);
  for (let depth = facts.frames.length + 1; depth < cx.depth; depth++) {
    const name = cx.parentType(depth).name;
    const text = line.text.slice(line.pos);
    facts.frames.push({
      from: cx.lineStart,
      callout:
        name !== "Blockquote" || !calloutCandidate.test(text)
          ? null
          : calloutHeaderPattern.test(text)
            ? "body"
            : "opaque",
    });
  }
}

function escaped(text: string, pos: number): boolean {
  let count = 0;
  while (text[--pos] === "\\") count++;
  return count % 2 === 1;
}

function closing(
  text: string,
  from: number,
  width: number,
  start: number,
): number {
  for (let pos = from; pos < text.length; pos++) {
    if (text[pos] !== "$" || escaped(text, pos)) continue;
    let run = 1;
    while (text[pos + run] === "$") run++;
    if (width === 1)
      return pos > start + 1 &&
        !/\s/.test(text[pos - 1]) &&
        !/\d/.test(text[pos + 1] ?? "")
        ? pos
        : -1;
    if (run >= 2 && pos > start + 2) return pos;
    pos += run - 1;
  }
  return -1;
}

function blockCandidate(cx: BlockContext, line: Line, anchor = cx.lineStart) {
  const facts = contexts.get(cx)!;
  if (
    facts.metadata &&
    absolute(facts, cx.lineStart + line.pos) < facts.metadata.to
  )
    return null;
  for (let depth = 1; depth < cx.depth; depth++)
    if (
      !/^(Blockquote|BulletList|OrderedList|ListItem)$/.test(
        cx.parentType(depth).name,
      )
    )
      return null;
  let openingPos = line.pos;
  const task = TaskList.parseBlock![0].leaf!(cx, {
    start: cx.lineStart + line.pos,
    content: line.text.slice(line.pos),
    parsers: [],
  });
  if (task) openingPos = line.skipSpace(line.pos + 3);
  if (
    (task &&
      line.countIndent(openingPos) - line.countIndent(line.pos + 4) > 3) ||
    line.indent - line.baseIndent > 3 ||
    line.text.slice(openingPos, openingPos + 2) !== "$$" ||
    line.text[openingPos + 2] === "$"
  )
    return null;
  const opening = cx.lineStart + openingPos;
  const offset = facts.start;
  const text = facts.text;
  let lineStart = cx.lineStart;
  let body = line;
  let end = -1;
  let close = -1;
  while (true) {
    end = text.indexOf("\n", lineStart - offset);
    if (end < 0) end = text.length;
    end += offset;
    const local = text.slice(lineStart - offset, end - offset);
    close = closing(
      local,
      lineStart === cx.lineStart ? openingPos + 2 : body.basePos,
      2,
      opening - lineStart,
    );
    if (close >= 0) {
      close += lineStart;
      break;
    }
    if (end - offset === text.length) break;
    lineStart = end + 1;
    const nextEnd = text.indexOf("\n", lineStart - offset);
    const nextBody = cx.matchContinuation(
      lineStart,
      text.slice(lineStart - offset, nextEnd < 0 ? text.length : nextEnd),
    );
    if (!nextBody) {
      end = nextEnd < 0 ? text.length + offset : nextEnd + offset;
      break;
    }
    body = nextBody;
  }
  facts.dependencies.push({
    from: absolute(
      facts,
      Math.min(
        anchor,
        cx.lineStart,
        ...facts.frames.map((frame) => frame.from),
      ),
    ),
    // Interruption lookahead belongs to the preceding leaf, even when unclosed.
    anchor: absolute(facts, anchor),
    to: absolute(facts, end),
    eof: end - offset === text.length,
  });
  if (
    close < 0 ||
    lineStart === cx.lineStart ||
    facts.frames.some((frame) => frame.callout === "opaque")
  )
    return null;
  const independent =
    /^[ \t]*$/.test(line.text.slice(openingPos + 2)) &&
    /^[ \t]*$/.test(
      text.slice(lineStart + body.basePos - offset, close - offset),
    ) &&
    /^[ \t]*$/.test(text.slice(close + 2 - offset, end - offset));
  if (!independent && facts.frames.some((frame) => frame.callout === "body"))
    return null;
  return { opening, task, lineStart, close, end, independent };
}

function standaloneCommentEnd(cx: BlockContext, line: Line): number | null {
  const facts = contexts.get(cx)!;
  if (
    cx.depth !== 1 ||
    line.indent > 3 ||
    !/^%%[\t ]*$/.test(line.text.slice(line.pos)) ||
    (facts.metadata && absolute(facts, cx.lineStart) < facts.metadata.to)
  )
    return null;
  const start = cx.lineStart + line.text.length - facts.start;
  const match = /\n {0,3}%%[\t ]*(?=\n|$)/.exec(facts.text.slice(start));
  const end = match ? start + match.index + match[0].length : facts.text.length;
  facts.dependencies.push({
    from: absolute(facts, cx.lineStart),
    anchor: absolute(facts, cx.lineStart),
    to: absolute(facts, facts.start + end),
    eof: end === facts.text.length,
  });
  return match ? facts.start + end : null;
}

const mathConfig: MarkdownConfig = {
  defineNodes: [
    { name: "MathBlock", block: true },
    "MathInline",
    "MathMark",
    "FootnoteMark",
    {
      name: "FootnoteDefinition",
      block: true,
      composite(_cx, line) {
        if (line.pos < line.text.length && line.indent < line.baseIndent + 4)
          return false;
        line.moveBaseColumn(line.baseIndent + 4);
        return true;
      },
    },
  ],
  wrap(inner, input, _fragments, ranges) {
    let text: string | undefined;
    const facts: ParseFacts = {
      metadata: metadataInputs.get(input) ?? null,
      // Only block math and standalone %% comments need lookahead.
      get text() {
        return (text ??= ranges
          .map(({ from, to }) => input.read(from, to))
          .join(""));
      },
      start: ranges[0].from,
      ranges,
      frames: [],
      dependencies: [],
      compact: new Map(),
    };
    contexts.set(inner, facts);
    inputs.set(input, facts);
    return inner;
  },
  parseBlock: [
    {
      name: "ObsidianCommentBlock",
      before: "HTMLBlock",
      parse(cx, line) {
        const to = standaloneCommentEnd(cx, line);
        if (to === null) return false;
        const from = cx.lineStart + line.pos;
        while (cx.lineStart + line.text.length < to && cx.nextLine()) {
          // Consume the original lines, including any blank or fenced source.
        }
        cx.addElement(cx.elt("ObsidianCommentBlock", from, to));
        cx.nextLine();
        return true;
      },
    },
    {
      name: "MathContainers",
      before: "LinkReference",
      parse(cx, line) {
        observe(cx, line);
        return false;
      },
    },
    {
      name: "FootnoteDefinition",
      before: "LinkReference",
      endLeaf(cx, line) {
        return (
          cx.parentType().name === "FootnoteDefinition" &&
          /^\[\^[^\]\r\n]+\]:[ \t]*/.test(line.text.slice(line.pos))
        );
      },
      parse(cx, line) {
        const facts = contexts.get(cx)!;
        if (
          facts.metadata &&
          absolute(facts, cx.lineStart + line.pos) < facts.metadata.to
        )
          return false;
        if (line.indent - line.baseIndent > 3) return false;
        const marker = /^\[\^[^\]\r\n]+\]:[ \t]*/.exec(
          line.text.slice(line.pos),
        );
        if (!marker) return false;
        cx.startComposite("FootnoteDefinition", line.pos);
        line.addMarker(
          cx.elt(
            "FootnoteMark",
            cx.lineStart + line.pos,
            cx.lineStart + line.pos + marker[0].length,
          ),
        );
        line.moveBase(line.pos + marker[0].length);
        return null;
      },
    },
    {
      name: "MathBlock",
      before: "FencedCode",
      endLeaf(cx, line, leaf) {
        if (!/^\$\$[ \t]*$/.test(line.text.slice(line.pos))) return false;
        observe(cx, line);
        for (let depth = 1; depth < cx.depth; depth++)
          if (
            !/^(Blockquote|BulletList|OrderedList|ListItem)$/.test(
              cx.parentType(depth).name,
            )
          )
            return false;
        if (!cx.matchContinuation(cx.lineStart, line.text)) return false;
        return blockCandidate(cx, line, leaf.start)?.independent ?? false;
      },
      parse(cx, line) {
        const facts = contexts.get(cx)!;
        const candidate = blockCandidate(cx, line);
        if (!candidate) return false;
        const { opening, task, lineStart, close, end, independent } = candidate;
        if (!independent) {
          facts.compact.set(opening, { close, lineStart });
          return false;
        }
        const marks: Element[] = [
          cx.elt("MathMark", opening, opening + 2),
          cx.elt("MathMark", close, close + 2),
        ];
        const taskStart = cx.lineStart + line.pos;
        const children: Element[] = [];
        while (cx.lineStart < lineStart) {
          cx.nextLine();
          children.push(...line.markers);
        }
        const math = cx.elt("MathBlock", opening, close + 2, [
          marks[0],
          ...children,
          marks[1],
        ]);
        cx.addElement(
          task
            ? cx.elt("Task", taskStart, end, [
                cx.elt("TaskMarker", taskStart, taskStart + 3),
                math,
              ])
            : math,
        );
        cx.nextLine();
        return true;
      },
      leaf(cx, leaf) {
        const facts = contexts.get(cx)!;
        let candidate = [...facts.compact].find(
          ([opening]) =>
            opening >= leaf.start && opening < leaf.start + leaf.content.length,
        )?.[1];
        return {
          beforeLine(cx, line, _leaf, matchedDepth) {
            if (candidate && cx.lineStart <= candidate.lineStart)
              return cx.lineStart === candidate.lineStart ? "inline" : "opaque";
            if (matchedDepth !== cx.depth) return null;
            observe(cx, line);
            const next = blockCandidate(cx, line, leaf.start);
            if (!next || next.independent) return null;
            facts.compact.set(next.opening, next);
            candidate = next;
            return "opaque";
          },
          nextLine() {
            return false;
          },
          finish() {
            return false;
          },
        };
      },
    },
  ],
  parseInline: [
    {
      name: "MathInline",
      after: "InlineCode",
      parse(cx, next, pos) {
        if (next !== 36) return -1;
        if (
          activeFacts?.metadata &&
          absolute(activeFacts, pos) < activeFacts.metadata.to
        )
          return -1;
        const compact = activeFacts?.compact.get(pos);
        if (compact)
          return cx.addElement(
            cx.elt("MathInline", pos, compact.close + 2, [
              cx.elt("MathMark", pos, pos + 2),
              cx.elt("MathMark", compact.close, compact.close + 2),
            ]),
          );
        const start = pos - cx.offset;
        if (
          cx.text[start - 1] === "$" &&
          !escaped(cx.text, start - 1) &&
          inlineEnds.get(cx) !== pos
        )
          return -1;
        let width = 1;
        while (cx.text[start + width] === "$") width++;
        if (
          width > 2 ||
          (width === 1 && /\s|^$/.test(cx.text[start + 1] ?? ""))
        )
          return -1;
        const endOfLine = cx.text.indexOf("\n", start);
        const text = endOfLine < 0 ? cx.text : cx.text.slice(0, endOfLine);
        const close = closing(text, start + width, width, start);
        if (close < 0) return -1;
        if (cx.hasOpenLink) {
          let brackets = 0;
          for (let cursor = start + width; cursor < close; cursor++) {
            if (escaped(text, cursor)) continue;
            if (text[cursor] === "[") brackets++;
            else if (text[cursor] === "]" && brackets-- === 0) return -1;
          }
        }
        inlineEnds.set(cx, cx.offset + close + width);
        return cx.addElement(
          cx.elt("MathInline", pos, cx.offset + close + width, [
            cx.elt("MathMark", pos, pos + width),
            cx.elt("MathMark", cx.offset + close, cx.offset + close + width),
          ]),
        );
      },
    },
  ],
};

function retainedDependencies(
  input: Input,
  fragments: readonly TreeFragment[],
  metadata: FrontmatterRange | null,
) {
  const inherited: Dependency[] = [];
  const invalid: { from: number; to: number }[] = [];
  for (const fragment of fragments) {
    const previous = metadataTrees.get(fragment.tree);
    const previousTo = previous ? previous.to - fragment.offset : 0;
    const nextTo = metadata?.to ?? 0;
    if (previous !== undefined && previousTo !== nextTo)
      invalid.push({ from: 0, to: Math.max(previousTo, nextTo) });
  }
  for (const fragment of fragments)
    for (const dep of dependencies.get(fragment.tree) ?? []) {
      const from = dep.from - fragment.offset;
      const to = dep.to - fragment.offset;
      const anchor = dep.anchor - fragment.offset;
      if (anchor < fragment.from || anchor >= fragment.to) continue;
      let covered = from;
      for (const part of fragments)
        if (
          part.tree === fragment.tree &&
          part.offset === fragment.offset &&
          part.from <= covered &&
          part.to > covered
        )
          covered = part.to;
      if (covered < to || (dep.eof && to !== input.length))
        invalid.push({ from, to: dep.eof ? input.length : to });
      else inherited.push({ from, to, anchor, eof: dep.eof });
    }
  let retained = [...fragments];
  for (const range of invalid)
    retained = retained.flatMap((fragment) => {
      if (fragment.to <= range.from || fragment.from >= range.to)
        return [fragment];
      const pieces: TreeFragment[] = [];
      if (fragment.from < range.from)
        pieces.push(
          new TreeFragment(
            fragment.from,
            range.from,
            fragment.tree,
            fragment.offset,
            fragment.openStart,
            true,
          ),
        );
      if (fragment.to > range.to)
        pieces.push(
          new TreeFragment(
            range.to,
            fragment.to,
            fragment.tree,
            fragment.offset,
            true,
            fragment.openEnd,
          ),
        );
      return pieces;
    });
  return { retained, inherited };
}

class MathParser extends Parser {
  constructor(readonly inner: Parser) {
    super();
  }
  createParse(
    input: Input,
    fragments: readonly TreeFragment[],
    ranges: readonly { from: number; to: number }[],
  ): PartialParse {
    const metadata = editorFrontmatter(input);
    metadataInputs.set(input, metadata);
    const { retained, inherited } = retainedDependencies(
      input,
      fragments,
      metadata,
    );
    const parse = this.inner.createParse(input, retained, ranges);
    const facts = inputs.get(input)!;
    return {
      advance() {
        const previous = activeFacts;
        activeFacts = facts;
        let tree: Tree | null;
        try {
          tree = parse.advance();
        } finally {
          activeFacts = previous;
        }
        if (tree) {
          metadataTrees.set(
            tree,
            facts.metadata ? { to: facts.metadata.to - facts.start } : null,
          );
          dependencies.set(
            tree,
            [
              ...inherited.filter(
                (dep) =>
                  !facts.dependencies.some(
                    (next) => next.anchor === dep.anchor,
                  ),
              ),
              ...facts.dependencies,
            ].map((dep) => ({
              ...dep,
              from: dep.from - facts.start,
              to: dep.to - facts.start,
              anchor: dep.anchor - facts.start,
            })),
          );
        }
        return tree;
      },
      get parsedPos() {
        return parse.parsedPos;
      },
      get stoppedAt() {
        return parse.stoppedAt;
      },
      stopAt(pos) {
        parse.stopAt(pos);
      },
    };
  }
}

export function createMathMarkdownSupport() {
  // Configure separately so this observer receives the original BlockContext,
  // before markdown() installs its standard mixed code/HTML parser wrapper.
  const base = new Language(
    markdownLanguage.data,
    (markdownLanguage.parser as MarkdownParser).configure([
      mathConfig,
      tildeChainGrammar,
      highlightGrammar,
      obsidianCommentGrammar,
      // A spaced empty bullet starts a list even after prose or a lazy quote.
      // Bare '-' and longer Setext underlines keep the standard grammar.
      { parseBlock: [{
        name: "EmptyBullet",
        endLeaf: (_, line) => line.pos === 0 && /^[-+*][ \t]+$/.test(line.text),
      }] },
    ]),
    [],
    markdownLanguage.name,
  );
  const native = markdown({ base });
  return new LanguageSupport(
    new Language(
      native.language.data,
      new MathParser(native.language.parser),
      [],
      native.language.name,
    ),
    native.support,
  );
}
