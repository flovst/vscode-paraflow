import { DecodingMode, EntityDecoder, htmlDecodeTree } from "entities/decode";

export interface HtmlTextSegment {
  readonly from: number;
  readonly to: number;
  readonly start: number;
  readonly end: number;
  readonly linear: boolean;
}

export function htmlTextSegments(raw: string): readonly HtmlTextSegment[] {
  const segments: HtmlTextSegment[] = [];
  let from = 0,
    display = 0,
    entityLength = 0;
  const decoder = new EntityDecoder(htmlDecodeTree, (codepoint) => {
    entityLength += String.fromCodePoint(codepoint).length;
  });
  function piece(to: number, length: number, linear: boolean): void {
    segments.push({ from, to, start: display, end: display + length, linear });
    from = to;
    display += length;
  }
  while (from < raw.length) {
    if (raw[from] === "&") {
      entityLength = 0;
      decoder.startEntity(DecodingMode.Legacy);
      let consumed = decoder.write(raw, from + 1);
      if (consumed === -1) consumed = decoder.end();
      if (consumed > 0) {
        piece(from + consumed, entityLength, false);
        continue;
      }
    }
    if (raw[from] === "\r") {
      piece(from + (raw[from + 1] === "\n" ? 2 : 1), 1, false);
      continue;
    }
    let to = from + 1;
    while (to < raw.length && raw[to] !== "&" && raw[to] !== "\r") to++;
    piece(to, to - from, true);
  }
  if (!segments.length) piece(0, 0, true);
  return segments;
}
