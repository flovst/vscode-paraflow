import { syntaxTree } from "@codemirror/language";
import type { Transaction } from "@codemirror/state";
import { plainTextChange } from "../markdown/documentText";

// Several projections depend on this same check. A text-only line may still
// be part of a list, quote, fence or a multi-line inline expression.
function inspect(tr: Transaction) {
  const change = plainTextChange(tr);
  if (!change) return null;
  const before = syntaxTree(tr.startState);
  const after = syntaxTree(tr.state);
  if (before.length !== tr.startState.doc.length || after.length !== tr.newDoc.length)
    return null;
  const a = before.resolveInner(change.from, -1);
  const b = after.resolveInner(change.from, -1);
  if (a.name !== b.name || a.parent?.name !== "Document" ||
      b.parent?.name !== "Document" || a.from !== b.from || a.to + change.delta !== b.to)
    return null;
  if (!/^(?:Paragraph|ATXHeading[1-6]|SetextHeading[12])$/.test(a.name)) return null;
  // Keep every inline node intact and outside the edit. Deleting a single
  // letter can otherwise create or remove a delimiter, link or math span.
  let next = b.firstChild;
  for (let child = a.firstChild; child; child = child.nextSibling) {
    if (child.from < change.to && child.to > change.from) return null;
    const shift = child.from >= change.to ? change.delta : 0;
    if (!next || next.name !== child.name ||
        next.from !== child.from + shift || next.to !== child.to + shift) return null;
    next = next.nextSibling;
  }
  return next ? null : change;
}

const cache = new WeakMap<Transaction, ReturnType<typeof inspect>>();

export function plainBlockChange(tr: Transaction) {
  if (!tr.docChanged) return null;
  const cached = cache.get(tr);
  if (cached !== undefined) return cached;
  const change = inspect(tr);
  cache.set(tr, change);
  return change;
}
