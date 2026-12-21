import { ensureSyntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { documentText } from "../../../markdown/documentText";

/** Root EOF separators only. Blank files and unfinished code remain literal. */
const cache = new WeakMap<object, { end: number; count: number; length: number; kind: string } | null>();
export function documentTail(state: EditorState) {
  if (cache.has(state.doc)) return cache.get(state.doc)!;
  const result = calculateTail(state);
  // A parser budget miss is temporary; retry after the background parse advances.
  if (result !== undefined) cache.set(state.doc, result);
  return result ?? null;
}
function calculateTail(state: EditorState) {
  const source = documentText(state.doc);
  const count = /\n*$/.exec(source)![0].length;
  const end = source.length - count;
  if (!end) return null;
  const tree = ensureSyntaxTree(state, source.length, 50);
  if (!tree) return undefined;
  const last = tree.topNode.lastChild;
  if (last?.name === "FencedCode" && last.getChildren("CodeMark").length < 2) return null;
  // Whitespace inside an unfinished HTML block belongs to that block.
  if (last?.name === "HTMLBlock" && last.to > end && !/<\/[a-z][^>]*>\s*$/i.test(source)) return null;
  const kind = /^(?:ATX|Setext)Heading/.test(last?.name ?? '') ? 'heading' : /^(FencedCode|CodeBlock)$/.test(last?.name ?? '') ? 'code' : last?.name === 'Table' || /<\/table>\s*$/i.test(source) ? 'table' : 'body';
  return { end, count, length: source.length, kind };
}
