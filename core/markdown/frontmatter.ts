import type { Input } from "@lezer/common";

export interface FrontmatterRange {
  readonly from: 0;
  readonly to: number;
  readonly closed: boolean;
}

/** Editor LF coordinates; a bounded prefix never invents a closing delimiter. */
export function editorFrontmatter(
  input: Pick<Input, "length" | "read">,
  through = input.length,
): FrontmatterRange | null {
  let position = 0;
  let start = 0;
  let pending = "";
  let opening = true;
  const limit = Math.min(through, input.length);
  while (position < limit || pending.length) {
    let newline = pending.indexOf("\n");
    if (newline < 0 && position < limit) {
      const end = Math.min(position + 256, limit);
      pending += input.read(position, end);
      position = end;
      newline = pending.indexOf("\n");
      if (newline < 0 && position < limit) continue;
    }
    const text = newline < 0 ? pending : pending.slice(0, newline);
    const end = start + text.length;
    if (opening) {
      if (!/^---[ \t]*$/.test(text)) return null;
      opening = false;
    } else if (/^(?:---|\.\.\.)[ \t]*$/.test(text)) {
      return {
        from: 0,
        to: end,
        closed: newline >= 0 || limit === input.length,
      };
    }
    if (newline < 0) break;
    pending = pending.slice(newline + 1);
    start = end + 1;
  }
  return opening ? null : { from: 0, to: limit, closed: false };
}
