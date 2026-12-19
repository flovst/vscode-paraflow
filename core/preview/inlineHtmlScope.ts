const voidHtmlTags = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

export function inlineHtmlDepthChange(value: string): number {
  const token = value.trim();
  if (/^<(?:!|\?)/.test(token)) {
    return 0;
  }
  if (/^<\s*\/\s*[A-Za-z][\w:-]*\b/.test(token)) {
    return -1;
  }
  const opening = /^<\s*([A-Za-z][\w:-]*)\b/.exec(token);
  if (
    opening === null ||
    /\/\s*>$/.test(token) ||
    voidHtmlTags.has(opening[1].toLowerCase())
  ) {
    return 0;
  }
  return 1;
}
