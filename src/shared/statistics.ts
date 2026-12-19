export interface Statistics { characters: number; words: number; lines: number; han: number; minutes: number }
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
/** Full Markdown source. Unicode code points, excluding whitespace; words by ICU segmentation. */
export function statistics(text: string): Statistics {
  let characters = 0, han = 0, nonHanWords = 0, words = 0;
  for (const c of text) { if (!/\s/u.test(c)) characters++; if (/\p{Script=Han}/u.test(c)) han++; }
  for (const token of segmenter.segment(text)) if (token.isWordLike) { words++; if (!/\p{Script=Han}/u.test(token.segment)) nonHanWords++; }
  return { characters, words, han, lines: text.split('\n').length, minutes: characters ? Math.max(1, Math.ceil(han / 400 + nonHanWords / 200)) : 0 };
}
export class StatisticsCache {
  private entries = new Map<string, { version: number; value: Statistics; source: string }>();
  get(uri: string, version: number, text: () => string) {
    let entry = this.entries.get(uri);
    if (!entry || entry.version !== version) { const source = text(); entry = { version, source, value: statistics(source) }; this.entries.set(uri, entry); }
    return entry;
  }
  delete(uri: string) { this.entries.delete(uri); }
}
