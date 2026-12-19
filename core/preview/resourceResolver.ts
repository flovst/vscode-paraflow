import {
  normalizeRelativeNotePath,
  type PathPolicy,
} from "../note-root/pathPolicy";

export type MarkdownTarget =
  | { kind: "fragment"; fragment: string }
  | { kind: "external"; url: string }
  | {
      kind: "local";
      relativePath: string;
      absolutePath: string;
      fragment?: string;
    }
  | {
      kind: "blocked";
      reason: "invalid" | "outside-root" | "unsupported-scheme";
    };

export interface ResourceContext {
  rootPath: string;
  currentRelativePath: string;
  policy: PathPolicy;
  absolutePath(rootPath: string, relativePath: string): string;
}

type BlockedReason = Extract<MarkdownTarget, { kind: "blocked" }>["reason"];

function blocked(reason: BlockedReason): MarkdownTarget {
  return { kind: "blocked", reason };
}

function hasMalformedPercentEscape(value: string): boolean {
  return /%(?![0-9A-Fa-f]{2})/.test(value);
}

function decode(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function canonicalAbsolutePath(path: string, caseSensitive: boolean): string {
  let canonical = path.replace(/[\\/]+/g, "/");
  if (
    canonical.length > 1 &&
    canonical.endsWith("/") &&
    !/^[A-Za-z]:\/$/.test(canonical)
  ) {
    canonical = canonical.replace(/\/+$/, "");
  }
  return caseSensitive ? canonical : canonical.toLowerCase();
}

function isContainedAbsolutePath(
  rootPath: string,
  absolutePath: string,
  caseSensitive: boolean,
): boolean {
  const root = canonicalAbsolutePath(rootPath, caseSensitive);
  const target = canonicalAbsolutePath(absolutePath, caseSensitive);
  const prefix = root.endsWith("/") ? root : `${root}/`;
  return target === root || target.startsWith(prefix);
}

interface RelativeSegments {
  readonly values: readonly string[];
  readonly keys: readonly string[];
}

function relativeSegments(
  path: string,
  policy: PathPolicy,
): RelativeSegments | null {
  const normalized = normalizeRelativeNotePath(path, {
    caseSensitive: true,
  });
  if (!normalized.ok) return null;
  const values = path.split(/[\\/]/);
  return {
    values,
    keys: values.map((segment) => {
      return policy.caseSensitive ? segment : segment.toLowerCase();
    }),
  };
}

export function resolveMarkdownTarget(
  source: string,
  context: ResourceContext,
  base: "note" | "root" = "note",
): MarkdownTarget {
  if (source.length === 0 || hasMalformedPercentEscape(source)) {
    return blocked("invalid");
  }

  const fragmentStart = source.indexOf("#");
  const pathSource =
    fragmentStart === -1 ? source : source.slice(0, fragmentStart);
  const fragmentSource =
    fragmentStart === -1 ? undefined : source.slice(fragmentStart + 1);

  if (pathSource.length === 0) {
    const fragment = decode(fragmentSource ?? "");
    return fragment === null
      ? blocked("invalid")
      : { kind: "fragment", fragment };
  }

  if (/^[\\/]/.test(pathSource) || /^[A-Za-z]:/.test(pathSource)) {
    return blocked("invalid");
  }

  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(pathSource)?.[1];
  if (scheme !== undefined) {
    if (!/^(?:https?|mailto)$/i.test(scheme)) {
      return blocked("unsupported-scheme");
    }
    try {
      return { kind: "external", url: new URL(source).href };
    } catch {
      return blocked("invalid");
    }
  }

  const current = relativeSegments(context.currentRelativePath, context.policy);
  if (current === null) {
    return blocked("invalid");
  }

  const decodedSegments: string[] = [];
  for (const encodedSegment of pathSource.split(/[\\/]/)) {
    const segment = decode(encodedSegment);
    if (
      segment === null ||
      segment.length === 0 ||
      segment.includes("/") ||
      segment.includes("\\") ||
      segment.includes("\0")
    ) {
      return blocked("invalid");
    }
    decodedSegments.push(segment);
  }

  const resolved = base === "root" ? [] : current.values.slice(0, -1);
  for (const segment of decodedSegments) {
    if (segment === ".") {
      continue;
    }
    if (segment === "..") {
      if (resolved.length === 0) {
        return blocked("outside-root");
      }
      resolved.pop();
      continue;
    }
    resolved.push(segment);
  }

  const normalized = normalizeRelativeNotePath(
    resolved.join("/"),
    context.policy,
  );
  if (!normalized.ok) {
    return blocked("invalid");
  }

  const absolutePath = context.absolutePath(
    context.rootPath,
    normalized.value.relativePath,
  );
  if (
    !isContainedAbsolutePath(
      context.rootPath,
      absolutePath,
      context.policy.caseSensitive,
    )
  ) {
    return blocked("outside-root");
  }

  const fragment =
    fragmentSource === undefined ? undefined : decode(fragmentSource);
  if (fragment === null) {
    return blocked("invalid");
  }

  return {
    kind: "local",
    relativePath: normalized.value.relativePath,
    absolutePath,
    ...(fragment === undefined ? {} : { fragment }),
  };
}

function encodePathSegment(segment: string): string {
  return encodeURIComponent(segment).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

export function relativeMarkdownTarget(
  currentRelativePath: string,
  targetRelativePath: string,
  policy: PathPolicy = { caseSensitive: true },
): string {
  const current = relativeSegments(currentRelativePath, policy);
  const target = relativeSegments(targetRelativePath, policy);
  if (current === null || target === null) {
    throw new TypeError("Markdown paths must be safe Note Root-relative paths");
  }

  const currentDirectory = current.values.slice(0, -1);
  const currentDirectoryKeys = current.keys.slice(0, -1);
  let sharedSegments = 0;
  while (
    sharedSegments < currentDirectory.length &&
    sharedSegments < target.values.length &&
    currentDirectoryKeys[sharedSegments] === target.keys[sharedSegments]
  ) {
    sharedSegments += 1;
  }

  return [
    ...currentDirectory.slice(sharedSegments).map(() => ".."),
    ...target.values.slice(sharedSegments).map(encodePathSegment),
  ].join("/");
}
