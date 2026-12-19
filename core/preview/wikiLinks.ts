import { decodeString } from "micromark-util-decode-string";
import type { NoteRecord } from "../identity/model";
import type { Root as MdastRoot } from "mdast";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";
import {
  normalizeRelativeNotePath,
  type PathPolicy,
} from "../note-root/pathPolicy";

export interface WikiLinkToken {
  from: number;
  to: number;
  target: string;
  heading?: string;
  alias?: string;
  displayText: string;
}

export interface WikiCandidate {
  noteId: string;
  relativePath: string;
}

export type WikiResolution =
  | ({ kind: "ready"; heading?: string } & WikiCandidate)
  | { kind: "fragment"; fragment: string }
  | { kind: "missing" }
  | {
      kind: "ambiguous";
      candidates: readonly WikiCandidate[];
      heading?: string;
    };

export interface WikiIndex {
  resolve(target: string): WikiResolution;
  insertionTarget(noteId: string): string;
}

interface ParsedTarget {
  target: string;
  heading?: string;
}

interface IndexedNote extends WikiCandidate {
  pathWithoutExtension: string;
  basename: string;
  basenameKey: string;
}

function parseTarget(source: string): ParsedTarget | undefined {
  const headingSeparator = source.indexOf("#");
  const target =
    headingSeparator === -1 ? source : source.slice(0, headingSeparator);
  const heading =
    headingSeparator === -1 ? undefined : source.slice(headingSeparator + 1);

  if (
    (target.trim().length === 0 &&
      (target.length !== 0 || heading === undefined)) ||
    heading?.trim().length === 0 ||
    (heading?.startsWith("^") && !/^\^[A-Za-z0-9-]+$/.test(heading))
  ) {
    return undefined;
  }
  return heading === undefined ? { target } : { target, heading };
}

function basename(target: string): string {
  return target.slice(target.lastIndexOf("/") + 1);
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

function compareCodePoints(left: string, right: string): number {
  const leftPoints = [...left];
  const rightPoints = [...right];
  const length = Math.min(leftPoints.length, rightPoints.length);
  for (let index = 0; index < length; index += 1) {
    const leftPoint = leftPoints[index]?.codePointAt(0) ?? 0;
    const rightPoint = rightPoints[index]?.codePointAt(0) ?? 0;
    if (leftPoint !== rightPoint) {
      return leftPoint - rightPoint;
    }
  }
  return leftPoints.length - rightPoints.length;
}

function removeMarkdownExtension(value: string, policy: PathPolicy): string {
  const comparable = policy.caseSensitive ? value : value.toLowerCase();
  return comparable.endsWith(".md") ? value.slice(0, -3) : value;
}

function targetKey(target: string, policy: PathPolicy): string | undefined {
  const normalized = normalizeRelativeNotePath(target, policy);
  if (!normalized.ok) {
    return undefined;
  }
  return normalized.value.pathKey;
}

function appendToIndex(
  index: Map<string, WikiCandidate[]>,
  key: string,
  candidate: WikiCandidate,
): void {
  const entries = index.get(key);
  if (entries === undefined) {
    index.set(key, [candidate]);
    return;
  }
  entries.push(candidate);
}

function withHeading<T extends WikiResolution>(
  resolution: T,
  heading: string | undefined,
): T {
  return heading === undefined ? resolution : { ...resolution, heading };
}

export function createWikiIndex(
  records: readonly Pick<NoteRecord, "noteId" | "relativePath" | "state">[],
  policy: PathPolicy,
): WikiIndex {
  const pathIndex = new Map<string, WikiCandidate[]>();
  const basenameIndex = new Map<string, WikiCandidate[]>();
  const notesById = new Map<string, IndexedNote>();

  for (const record of records) {
    if (record.state !== "ready") {
      continue;
    }

    const normalized = normalizeRelativeNotePath(record.relativePath, policy);
    if (!normalized.ok) {
      throw new Error(`Invalid ready note path: ${record.relativePath}`);
    }

    const pathWithoutExtension = removeMarkdownExtension(
      record.relativePath.replaceAll("\\", "/").normalize("NFC"),
      policy,
    );
    const pathKey = removeMarkdownExtension(normalized.value.pathKey, policy);
    const basenameValue = basename(pathWithoutExtension);
    const basenameKey = targetKey(basenameValue, policy);
    if (basenameKey === undefined) {
      throw new Error(`Invalid ready note basename: ${record.relativePath}`);
    }

    const candidate = {
      noteId: record.noteId,
      relativePath: record.relativePath,
    };
    appendToIndex(pathIndex, pathKey, candidate);
    appendToIndex(basenameIndex, basenameKey, candidate);
    notesById.set(record.noteId, {
      ...candidate,
      pathWithoutExtension,
      basename: basenameValue,
      basenameKey,
    });
  }

  const sortCandidates = (entries: WikiCandidate[]): void => {
    entries.sort(
      (left, right) =>
        compareCodePoints(left.relativePath, right.relativePath) ||
        compareCodePoints(left.noteId, right.noteId),
    );
  };
  for (const entries of pathIndex.values()) {
    sortCandidates(entries);
  }
  for (const entries of basenameIndex.values()) {
    sortCandidates(entries);
  }

  function resolve(targetSource: string): WikiResolution {
    const parsed = parseTarget(targetSource);
    if (parsed === undefined) {
      return { kind: "missing" };
    }
    if (parsed.target === "") {
      return { kind: "fragment", fragment: parsed.heading! };
    }

    const key = targetKey(parsed.target, policy);
    if (key === undefined) {
      return { kind: "missing" };
    }
    const index = parsed.target.includes("/") ? pathIndex : basenameIndex;
    const candidates =
      index.get(key) ?? index.get(removeMarkdownExtension(key, policy));
    if (candidates === undefined || candidates.length === 0) {
      return { kind: "missing" };
    }
    if (candidates.length === 1) {
      return withHeading({ kind: "ready", ...candidates[0] }, parsed.heading);
    }
    return withHeading(
      { kind: "ambiguous", candidates: [...candidates] },
      parsed.heading,
    );
  }

  return {
    resolve,
    insertionTarget(noteId) {
      const note = notesById.get(noteId);
      if (note === undefined) {
        throw new Error(`Unknown ready Wiki note: ${noteId}`);
      }
      return basenameIndex.get(note.basenameKey)?.length === 1
        ? note.basename
        : note.pathWithoutExtension;
    },
  };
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
