import type { TextDocument } from 'vscode';
import { normalize } from '../shared/sync';

type Document = Pick<TextDocument, 'version' | 'getText'>;
const sources = new WeakMap<Document, DocumentSource>();

// All panels use LF offsets, even when VS Code stores CRLF. Read each version
// once and build line starts only when an edit or cursor needs a position.
class DocumentSource {
  private starts = [0];
  private scanned = 0;
  constructor(readonly version: number, readonly text: string) {}

  positionAt(offset: number) {
    if (offset > this.scanned) {
      for (let i = this.scanned; i < offset; i++) {
        if (this.text.charCodeAt(i) === 10) this.starts.push(i + 1);
      }
      this.scanned = offset;
    }
    let line = 0, high = this.starts.length;
    while (line + 1 < high) {
      const middle = (line + high) >>> 1;
      if (this.starts[middle] <= offset) line = middle;
      else high = middle;
    }
    return { line, character: offset - this.starts[line] };
  }
}

export function documentSource(document: Document) {
  let source = sources.get(document);
  if (source?.version !== document.version) {
    source = new DocumentSource(document.version, normalize(document.getText()));
    sources.set(document, source);
  }
  return source;
}
