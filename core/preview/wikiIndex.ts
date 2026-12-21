import {
  normalizeRelativeNotePath,
  type PathPolicy,
} from "../note-root/pathPolicy";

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

export function parseTarget(source: string): ParsedTarget | undefined {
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

export function basename(target: string): string {
  return target.slice(target.lastIndexOf("/") + 1);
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

export interface WikiSuggestion {
  label: string;
  path: string;
  target: string;
}

const withoutExtension = (value: string) => value.replace(/\.(?:md|markdown)$/i, "");

/** One entry per file. Only the affected names change on a filesystem event. */
export function createWikiIndex(
  records: readonly { noteId: string; relativePath: string; state: string }[],
  policy: PathPolicy,
) {
  const paths = new Map<string, Set<WikiCandidate>>();
  const names = new Map<string, Set<WikiCandidate>>();
  const byId = new Map<string, WikiCandidate>();
  let searchable: { item: WikiCandidate; path: string; name: string }[] | undefined;
  const key = (value: string) => normalizeRelativeNotePath(value, policy);
  function change(candidate: WikiCandidate, add: boolean) {
    const normalized = key(candidate.relativePath);
    if (!normalized.ok) throw new Error("Invalid note path");
    const path = normalized.value.pathKey;
    for (const [index, value] of [[paths, path], [names, basename(path)]] as const) {
      const stem = withoutExtension(value);
      for (const k of stem === value ? [value] : [value, stem]) {
        let group = index.get(k);
        if (add) {
          if (!group) index.set(k, group = new Set());
          group.add(candidate);
        } else if (group) {
          group.delete(candidate);
          if (group.size === 0) index.delete(k);
        }
      }
    }
  }
  function remove(noteId: string) {
    const old = byId.get(noteId);
    if (old) {
      change(old, false);
      byId.delete(noteId);
      searchable = undefined;
    }
  }
  function add(noteId: string, relativePath: string) {
    if (byId.get(noteId)?.relativePath === relativePath) return;
    remove(noteId);
    const candidate = { noteId, relativePath };
    change(candidate, true);
    byId.set(noteId, candidate);
    searchable = undefined;
  }
  for (const record of records) {
    if (record.state === "ready") add(record.noteId, record.relativePath);
  }
  function resolve(source: string): WikiResolution {
    const parsed = parseTarget(source);
    if (!parsed) return { kind: "missing" };
    const { target, heading } = parsed;
    if (target === "") return { kind: "fragment", fragment: heading! };
    const normalized = key(target.replace(/^\.\//, ""));
    if (!normalized.ok) return { kind: "missing" };
    const index = /[/\\]/.test(target) ? paths : names;
    const group = index.get(normalized.value.pathKey);
    if (!group) return { kind: "missing" };
    const candidates = [...group];
    const suffix = heading === undefined ? {} : { heading };
    if (candidates.length === 1) return { kind: "ready", ...candidates[0], ...suffix };
    candidates.sort((a, b) => compareCodePoints(a.relativePath, b.relativePath) || compareCodePoints(a.noteId, b.noteId));
    return { kind: "ambiguous", candidates, ...suffix };
  }
  function insertionTarget(noteId: string): string {
    const note = byId.get(noteId);
    if (!note) throw new Error("Unknown Wiki note");
    const path = note.relativePath.replaceAll("\\", "/");
    const stem = withoutExtension(path);
    const absolute = path.includes("/") ? path : "./" + path;
    for (const target of [basename(stem), withoutExtension(absolute), absolute]) {
      const normalized = key(target.replace(/^\.\//, ""));
      if (!normalized.ok) continue;
      const group = (target.includes("/") ? paths : names).get(normalized.value.pathKey);
      if (group?.size === 1 && group.has(note)) return target;
    }
    return absolute;
  }
  function suggest(query: string, limit = 60): WikiSuggestion[] {
    // Sort once after a file event. Keep only the first page of each rank
    // so a common prefix doesn't allocate or sort thousands of matches.
    if (!searchable) {
      searchable = [];
      for (const item of byId.values()) {
        const path = item.relativePath.normalize("NFC").toLowerCase();
        if (!/[[\]#|\r\n]/.test(path))
          searchable.push({ item, path, name: withoutExtension(basename(path)) });
      }
      searchable.sort((a, b) => a.item.relativePath < b.item.relativePath ? -1
        : a.item.relativePath > b.item.relativePath ? 1 : 0);
    }
    const search = query.normalize("NFC").toLowerCase();
    const best = !search || (!policy.caseSensitive && !names.has(search)) ? 1 : 0;
    const groups: WikiCandidate[][] = [[], [], [], []];
    for (const { item, path, name } of searchable) {
      if (!path.includes(search)) continue;
      const rank = name === search ? 0 : name.startsWith(search) ? 1 : name.includes(search) ? 2 : 3;
      if (groups[rank].length < limit) groups[rank].push(item);
      if (groups[best].length >= limit) break;
    }
    return groups.flat().slice(0, limit).map(item => ({
      label: withoutExtension(basename(item.relativePath)),
      path: item.relativePath,
      target: insertionTarget(item.noteId),
    }));
  }
  return { add, remove, resolve, insertionTarget, suggest };
}
