import type { SourceChange } from "./sourceBuffer";

/** A disk replacement has no transaction ranges; retain its unchanged edges. */
export function remoteReplacementChanges(
  current: string,
  next: string,
): readonly SourceChange[] {
  if (current === next) return [];
  let from = 0;
  const end = Math.min(current.length, next.length);
  while (from < end && current.charCodeAt(from) === next.charCodeAt(from))
    from += 1;
  let to = current.length;
  let nextTo = next.length;
  while (
    to > from &&
    nextTo > from &&
    current.charCodeAt(to - 1) === next.charCodeAt(nextTo - 1)
  ) {
    to -= 1;
    nextTo -= 1;
  }
  return [{ from, to, insert: next.slice(from, nextTo) }];
}
