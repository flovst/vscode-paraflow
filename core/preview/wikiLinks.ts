import { decodeString } from "micromark-util-decode-string";
import type { Root as MdastRoot } from "mdast";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { parseTarget, basename, type WikiIndex } from "./wikiIndex";
export { createWikiIndex, type WikiIndex, type WikiCandidate, type WikiResolution } from "./wikiIndex";

export interface WikiLinkToken {
  from: number;
  to: number;
  target: string;
  heading?: string;
  alias?: string;
  displayText: string;
}

const wikiMarkdownEscapes = /\\([\\*_`<>&~])/g;

function decodeMarkdownEscapes(value: string): string {
  return value.replace(wikiMarkdownEscapes, "$1");
}

function escapeMarkdownText(value: string): string {
  return value.replace(/[\\*_`<>&~]/g, "\\$&");
}

function parseTokenBody(
  source: string,
  decodeEscapes: boolean,
): Omit<WikiLinkToken, "from" | "to"> | undefined {
  if (
    source.includes("\n") ||
    source.includes("\r") ||
    source.includes("[") ||
    source.includes("]")
  ) {
    return undefined;
  }

  const aliasSeparator = source.indexOf("|");
  if (aliasSeparator !== -1 && source.indexOf("|", aliasSeparator + 1) !== -1) {
    return undefined;
  }

  const targetSource =
    aliasSeparator === -1 ? source : source.slice(0, aliasSeparator);
  const aliasSource =
    aliasSeparator === -1 ? undefined : source.slice(aliasSeparator + 1);
  const alias =
    aliasSource === undefined
      ? undefined
      : decodeEscapes
        ? decodeMarkdownEscapes(aliasSource)
        : aliasSource;
  const parsed = parseTarget(targetSource);
  if (parsed === undefined || alias?.trim().length === 0) {
    return undefined;
  }

  return {
    ...parsed,
    ...(alias === undefined ? {} : { alias }),
    displayText:
      alias ??
      (parsed.target === "" ? `#${parsed.heading}` : basename(parsed.target)),
  };
}

export function parseWikiLinks(
  source: string,
  options: { decodeEscapes?: boolean } = {},
): WikiLinkToken[] {
  const tokens: WikiLinkToken[] = [];
  let cursor = 0;

  while (cursor < source.length) {
    const from = source.indexOf("[[", cursor);
    if (from === -1) {
      break;
    }
    const closing = source.indexOf("]]", from + 2);
    if (closing === -1) {
      break;
    }

    const parsed = parseTokenBody(
      source.slice(from + 2, closing),
      options.decodeEscapes !== false,
    );
    const to = closing + 2;
    if (parsed !== undefined && source[from - 1] !== "!") {
      tokens.push({ from, to, ...parsed });
    }
    cursor = to;
  }

  return tokens;
}

export interface WikiDisplayMap {
  readonly text: string;
  readonly source: { readonly from: number; readonly to: number };
  readonly pieces: readonly {
    readonly from: number;
    readonly to: number;
    readonly start: number;
    readonly end: number;
    readonly linear: boolean;
  }[];
}

type WikiDisplayPiece = WikiDisplayMap["pieces"][number];

function wikiUtf16Boundary(
  text: string,
  offset: number,
  association: -1 | 1,
): number {
  const before = text.charCodeAt(offset - 1);
  const after = text.charCodeAt(offset);
  return before >= 0xd800 &&
    before <= 0xdbff &&
    after >= 0xdc00 &&
    after <= 0xdfff
    ? offset + association
    : offset;
}

export function wikiSourcePosition(
  map: WikiDisplayMap,
  displayOffset: number,
  association: -1 | 1,
): number {
  if (displayOffset <= 0) return map.source.from;
  if (displayOffset >= map.text.length) return map.source.to;
  const offset = wikiUtf16Boundary(map.text, displayOffset, association);
  const piece = map.pieces.find(
    (item) => item.start <= offset && offset <= item.end,
  )!;
  if (piece.linear) return piece.from + offset - piece.start;
  if (offset === piece.start) return piece.from;
  if (offset === piece.end) return piece.to;
  return association < 0 ? piece.from : piece.to;
}

export function wikiDisplayPosition(
  map: WikiDisplayMap,
  sourceOffset: number,
  association: -1 | 1,
): number {
  if (sourceOffset <= map.source.from) return 0;
  if (sourceOffset >= map.source.to) return map.text.length;
  const piece = map.pieces.find(
    (item) => item.from <= sourceOffset && sourceOffset <= item.to,
  )!;
  if (piece.linear)
    return wikiUtf16Boundary(
      map.text,
      piece.start + sourceOffset - piece.from,
      association,
    );
  if (sourceOffset === piece.from) return piece.start;
  if (sourceOffset === piece.to) return piece.end;
  return association < 0 ? piece.start : piece.end;
}

export function wikiDisplayMap(
  source: string,
  token: WikiLinkToken,
  options: { decodeEntities: boolean },
): WikiDisplayMap {
  const bodyFrom = token.from + 2;
  const bodyTo = token.to - 2;
  const aliasFrom =
    token.alias === undefined
      ? undefined
      : bodyFrom + source.slice(bodyFrom, bodyTo).indexOf("|") + 1;
  const from = aliasFrom ?? bodyFrom + token.target.lastIndexOf("/") + 1;
  const to =
    aliasFrom !== undefined || token.target === ""
      ? bodyTo
      : bodyFrom + token.target.length;
  const raw = source.slice(from, to);
  const pieces: WikiDisplayPiece[] = [];
  let text = "";
  const append = (
    rawFrom: number,
    rawTo: number,
    value: string,
    linear: boolean,
  ) => {
    if (!value.length) return;
    pieces.push({
      from: rawFrom,
      to: rawTo,
      start: text.length,
      end: text.length + value.length,
      linear,
    });
    text += value;
  };
  let cursor = 0;
  // Tokens parsed with decodeEscapes:false already carry literal alias text.
  if (aliasFrom !== undefined && token.alias !== raw) {
    for (const match of raw.matchAll(wikiMarkdownEscapes)) {
      append(
        from + cursor,
        from + match.index,
        raw.slice(cursor, match.index),
        true,
      );
      append(
        from + match.index,
        from + match.index + match[0].length,
        match[1],
        false,
      );
      cursor = match.index + match[0].length;
    }
  }
  append(from + cursor, to, raw.slice(cursor), true);
  const base: WikiDisplayMap = { text, source: { from, to }, pieces };
  if (!options.decodeEntities) return base;

  const decodedPieces: WikiDisplayPiece[] = [];
  let decodedText = "";
  const appendDecoded = (
    rawFrom: number,
    rawTo: number,
    value: string,
    linear: boolean,
  ) => {
    if (!value.length) return;
    decodedPieces.push({
      from: rawFrom,
      to: rawTo,
      start: decodedText.length,
      end: decodedText.length + value.length,
      linear,
    });
    decodedText += value;
  };
  const appendRange = (start: number, end: number) => {
    for (const piece of base.pieces) {
      const left = Math.max(start, piece.start);
      const right = Math.min(end, piece.end);
      if (left >= right) continue;
      appendDecoded(
        piece.linear ? piece.from + left - piece.start : piece.from,
        piece.linear ? piece.from + right - piece.start : piece.to,
        base.text.slice(left, right),
        piece.linear,
      );
    }
  };
  cursor = 0;
  for (const match of base.text.matchAll(
    /&(?:#(?:x[\da-f]+|\d+)|[a-z][\da-z]+);/gi,
  )) {
    appendRange(cursor, match.index);
    const decoded = decodeString(match[0]);
    const end = match.index + match[0].length;
    if (decoded === match[0]) appendRange(match.index, end);
    else
      appendDecoded(
        wikiSourcePosition(base, match.index, -1),
        wikiSourcePosition(base, end, 1),
        decoded,
        false,
      );
    cursor = end;
  }
  appendRange(cursor, base.text.length);
  return { text: decodedText, source: base.source, pieces: decodedPieces };
}

function assertWikiPart(value: string, name: string): void {
  if (
    value.includes("\n") ||
    value.includes("\r") ||
    value.includes("[") ||
    value.includes("]") ||
    value.includes("|")
  ) {
    throw new Error(`MARKDOWN_WIKI_${name.toUpperCase()}_INVALID`);
  }
}

const wikiInsertionParser = unified()
  .use(remarkParse)
  .use(remarkFrontmatter, ["yaml"])
  .use(remarkGfm)
  .use(remarkMath)
  .freeze();

function assertWikiTarget(value: string): void {
  const source = `[[${value}]]`;
  const tree = wikiInsertionParser.parse(source) as MdastRoot;
  const block = tree.children.length === 1 ? tree.children[0] : undefined;
  const child =
    block?.type === "paragraph" && block.children.length === 1
      ? block.children[0]
      : undefined;
  const tokens =
    child?.type === "text"
      ? parseWikiLinks(child.value, { decodeEscapes: false })
      : [];
  const token = tokens.length === 1 ? tokens[0] : undefined;

  if (
    child?.type !== "text" ||
    child.value.length !== source.length ||
    token?.from !== 0 ||
    token.to !== child.value.length ||
    token.target !== value ||
    token.heading !== undefined ||
    token.alias !== undefined
  ) {
    throw new Error("MARKDOWN_WIKI_TARGET_INVALID");
  }
}

export function formatWikiInsertion(
  index: WikiIndex,
  noteId: string,
  displayText = "",
  heading?: string,
): string {
  const target = index.insertionTarget(noteId);
  assertWikiTarget(target);
  const defaultDisplay = basename(target);
  const headingSuffix =
    heading === undefined || heading.length === 0 ? "" : `#${heading}`;
  const alias =
    displayText.length > 0 && displayText !== defaultDisplay
      ? escapeMarkdownText(displayText)
      : undefined;

  if (headingSuffix.length > 0) {
    assertWikiPart(heading!, "heading");
  }
  if (alias !== undefined) {
    assertWikiPart(displayText, "alias");
  }

  return `[[${target}${headingSuffix}${alias === undefined ? "" : `|${alias}`}]]`;
}
