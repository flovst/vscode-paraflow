export interface Statistics { characters: number; words: number; lines: number; han: number; minutes: number }
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
/** Full Markdown source. Unicode code points, excluding whitespace; words by ICU segmentation. */
export function statistics(text: string): Statistics {
  let characters = 0, han = 0, nonHanWords = 0, words = 0;
  for (const c of text) { if (!/\s/u.test(c)) characters++; if (/\p{Script=Han}/u.test(c)) han++; }
  for (const token of segmenter.segment(text)) if (token.isWordLike) { words++; if (!/\p{Script=Han}/u.test(token.segment)) nonHanWords++; }
  return { characters, words, han, lines: text.split('\n').length, minutes: characters ? Math.max(1, Math.ceil(han / 400 + nonHanWords / 200)) : 0 };
}
interface DocumentStatistics { version: number; value: Statistics; source: string }
export class StatisticsCache {
  private entries = new Map<string, DocumentStatistics>();
  private selected?: { text: string; value: Statistics };
  get(uri: string, version: number, text: () => string) {
    let entry = this.entries.get(uri);
    if (!entry || entry.version !== version) { const source = text(); entry = { version, source, value: statistics(source) }; this.entries.set(uri, entry); }
    return entry;
  }
  selection(document: DocumentStatistics, text?: string) {
    if (!text) { this.selected = undefined; return; }
    if (text === document.source) return document.value;
    if (text !== this.selected?.text) this.selected = { text, value: statistics(text) };
    return this.selected.value;
  }
  delete(uri: string) { this.entries.delete(uri); this.selected = undefined; }
}

/** A fixed window keeps counts updating even during uninterrupted typing. */
export class StatisticsRefresh<Panel> {
  private pending?: { panel: Panel; timer: ReturnType<typeof setTimeout> };
  constructor(private readonly refresh: () => void) {}
  waitingFor(panel: Panel) { return this.pending?.panel === panel; }
  defer(panel: Panel) {
    if (this.waitingFor(panel)) return;
    this.cancel();
    this.pending = { panel, timer: setTimeout(() => this.flush(), 200) };
  }
  flush() {
    if (!this.pending) return;
    this.cancel();
    this.refresh();
  }
  cancel() {
    if (this.pending) clearTimeout(this.pending.timer);
    this.pending = undefined;
  }
}
