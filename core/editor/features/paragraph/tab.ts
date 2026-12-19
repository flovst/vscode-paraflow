import type { Text } from "@codemirror/state";

const anchor = "\u200b";

export function bodyTabAnchor(body: string): number | null {
  const match = /^[ \t]*\u200b(?=[ \t]*\t)/.exec(body);
  return match ? match[0].length - 1 : null;
}

// The leading formatting anchor keeps a body tab from becoming Markdown code.
export function bodyTabInsertion(
  doc: Text,
  bodyFrom: number,
  position: number,
): { from: number; insert: string } {
  const body = doc.sliceString(bodyFrom, doc.lineAt(position).to);
  const delimiter = bodyTabAnchor(body);
  if (delimiter !== null && position === bodyFrom + delimiter)
    return { from: position + 1, insert: "\t" };
  const leading = /^[ \t]*$/.test(doc.sliceString(bodyFrom, position));
  return {
    from: position,
    insert: leading && delimiter === null ? anchor + "\t" : "\t",
  };
}

function withAnchor(whitespace: string): string {
  return whitespace.includes("\t") ? anchor + whitespace : whitespace;
}

export function splitLeadingBodyTabs(
  doc: Text,
  bodyFrom: number,
  from: number,
  to: number,
  separator: string,
) {
  const body = doc.sliceString(bodyFrom, doc.lineAt(from).to);
  const delimiter = bodyTabAnchor(body);
  if (delimiter === null) return null;
  const leading = /^[ \t]*\u200b[ \t]*/.exec(body)![0];
  if (bodyFrom + leading.length < from) return null;
  const left = withAnchor(body.slice(0, from - bodyFrom).replace(anchor, ""));
  const right = withAnchor(leading.slice(to - bodyFrom).replace(anchor, ""));
  return {
    change: {
      from: bodyFrom,
      to: Math.max(to, bodyFrom + leading.length),
      insert: left + separator + right,
    },
    caret:
      bodyFrom +
      left.length +
      separator.length +
      (right.startsWith(anchor) ? 1 : 0),
  };
}

export function removeLastLeadingBodyTab(
  doc: Text,
  bodyFrom: number,
  position: number,
  direction: "backward" | "forward",
) {
  const body = doc.sliceString(bodyFrom, doc.lineAt(position).to);
  const delimiter = bodyTabAnchor(body);
  if (delimiter === null) return null;
  const tab = position - bodyFrom - (direction === "backward" ? 1 : 0);
  const leading = /^[ \t]*\u200b[ \t]*/.exec(body)![0];
  if (
    leading[tab] !== "\t" ||
    leading.indexOf("\t") !== leading.lastIndexOf("\t")
  )
    return null;
  return {
    change: {
      from: bodyFrom,
      to: bodyFrom + leading.length,
      insert: leading.replace(anchor, "").replace("\t", ""),
    },
    caret: bodyFrom + tab - (delimiter < tab ? 1 : 0),
  };
}
