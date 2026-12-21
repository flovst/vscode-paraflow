import type { Text, Transaction } from "@codemirror/state";

// A webview owns one active document. Don't retain a flat copy for each undo step.
let current: Text | undefined;
let source: string;
export function documentText(doc: Text): string {
  if (doc !== current) {
    source = doc.toString();
    current = doc;
  }
  return source;
}

interface PlainChange {
  readonly from: number;
  readonly to: number;
  readonly delta: number;
}

const plainBody = /^[\p{L}\p{N}][\p{L}\p{N}\p{M} .,，。！？：、!?]*$/u;
const word = /^[\p{L}\p{N}\p{M}]*$/u;

/** A single word edit. Callers must still verify the owning syntax block. */
export function plainTextChange(tr: Transaction): PlainChange | null {
  if (!tr.docChanged || tr.reconfigured) return null;
  let result: PlainChange | null = null;
  let count = 0;
  tr.changes.iterChangedRanges((from, to, start, end) => {
    if (++count !== 1) {
      result = null;
      return;
    }
    const doc = tr.startState.doc;
    const line = doc.lineAt(from);
    if (to > line.to || from === line.from || end > tr.newDoc.lineAt(start).to) return;
    // Restrict the fast path to text after a nonempty prefix. Changing the
    // beginning of a line can reclassify the entire containing Markdown block.
    const offset = from - line.from;
    const prefix = /^(?:#{1,6} +)?/.exec(line.text)![0].length;
    if (offset <= prefix) return;
    // In a rich paragraph, stay inside an existing word. The caller also
    // compares the surrounding parsed inline tokens before reusing them.
    if (!plainBody.test(line.text.slice(prefix)) &&
        (!/[\p{L}\p{N}\p{M}]$/u.test(line.text.slice(0, offset)) ||
         !/^[\p{L}\p{N}\p{M}]/u.test(line.text.slice(to - line.from)))) return;
    if (!word.test(line.text.slice(offset, to - line.from)) ||
        !word.test(tr.newDoc.sliceString(start, end))) return;
    const after = tr.newDoc.lineAt(start);
    if (after.text.endsWith(" ") !== line.text.endsWith(" ") ||
        after.text.endsWith("  ") !== line.text.endsWith("  ")) return;
    result = { from, to, delta: end - to };
  });
  return result;
}
