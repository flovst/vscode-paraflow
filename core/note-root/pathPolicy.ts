type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; issues: { code: "invalid-type"; field: "relativePath" }[] };

export interface PathPolicy {
  caseSensitive: boolean;
}

export interface RelativeNotePath {
  relativePath: string;
  pathKey: string;
}

function invalid(): ValidationResult<RelativeNotePath> {
  return {
    ok: false,
    issues: [{ code: "invalid-type", field: "relativePath" }],
  };
}

export function normalizeRelativeNotePath(
  input: string,
  policy: PathPolicy,
): ValidationResult<RelativeNotePath> {
  if (
    input.length === 0 ||
    input.includes("\0") ||
    input.startsWith("/") ||
    input.startsWith("\\") ||
    /^[A-Za-z]:/.test(input)
  ) {
    return invalid();
  }

  const segments = input.split(/[\\/]/);
  if (
    segments.some(
      (segment) => segment.length === 0 || segment === "." || segment === "..",
    )
  ) {
    return invalid();
  }

  const normalized = segments.join("/").normalize("NFC");
  return {
    ok: true,
    value: {
      relativePath: input,
      pathKey: policy.caseSensitive ? normalized : normalized.toLowerCase(),
    },
  };
}

export function notePathFromAbsolute(
  rootPath: string,
  input: string,
  policy: PathPolicy,
): string {
  const root = rootPath.replace(/\\/g, "/").replace(/\/$/, "");
  const absolute = input.replace(/\\/g, "/");
  const prefix = `${root}/`;
  if (
    !(policy.caseSensitive ? absolute : absolute.toLowerCase()).startsWith(
      policy.caseSensitive ? prefix : prefix.toLowerCase(),
    )
  )
    throw new Error("LIFECYCLE_UNSAFE_PATH");
  const relative = absolute.slice(prefix.length);
  if (!normalizeRelativeNotePath(relative, policy).ok)
    throw new Error("LIFECYCLE_UNSAFE_PATH");
  return relative;
}
