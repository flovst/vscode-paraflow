import type { ListPrefix, SourceRange } from "./model";

export function markdownColumns(text: string): number {
  let column = 0;
  for (const character of text) {
    column += character === "\t" ? 4 - (column % 4) : 1;
  }
  return column;
}

/** Task identity is supplied by the standard GFM TaskMarker, never guessed. */
export function parseMarkerPrefix(
  lineText: string,
  lineFrom = 0,
  taskMarker?: SourceRange,
): ListPrefix | null {
  const match = /^([ \t]*)([-+*]|\d+[.)])([ \t])/.exec(lineText);
  if (!match) return null;
  const [, indentText, markerText, separatorText] = match;
  const orderedValue = /^\d/.test(markerText)
    ? Number.parseInt(markerText, 10)
    : null;
  const outerEnd = taskMarker ? taskMarker.from : lineFrom + match[0].length;
  const taskEnd = taskMarker ? taskMarker.to + 1 : outerEnd;
  const delimiter =
    lineText[taskEnd - lineFrom] === "\u200b"
      ? { from: taskEnd, to: taskEnd + 1 }
      : null;
  return {
    kind: taskMarker ? "task" : orderedValue === null ? "unordered" : "ordered",
    full: { from: lineFrom, to: delimiter?.to ?? taskEnd },
    outerMarker: { from: lineFrom, to: outerEnd },
    taskToken: taskMarker ? { from: taskMarker.from, to: taskEnd } : null,
    delimiter,
    markerText,
    orderedValue,
    indentText,
    separatorText,
    indentColumns: markdownColumns(indentText),
    bodyColumn: markdownColumns(lineText.slice(0, taskEnd - lineFrom)),
  };
}
