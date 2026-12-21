import type { Text } from "@codemirror/state";
import type { ContainerAncestor } from "../../containerSource";

/** Character spans are half-open; body rows also own their line-end caret. */
export interface QuoteSourceRange {
  readonly from: number;
  readonly to: number;
}

export interface QuoteNode {
  readonly syntax: QuoteSourceRange;
  readonly parent: number | null;
  readonly depth: number;
  readonly listAncestor: QuoteSourceRange | null;
  /** Actual QuoteMarks plus at most one following space or Tab, in source order. */
  readonly prefixes: readonly QuoteSourceRange[];
}

export type QuoteAncestor = ContainerAncestor;

export interface QuoteBodyRow {
  readonly quote: number;
  readonly line: QuoteSourceRange;
  readonly ancestors: readonly QuoteAncestor[];
  readonly bodyFrom: number;
  readonly depth: number;
  readonly parserOwner: QuoteSourceRange & { readonly name: string };
  readonly kind: "paragraph" | "empty";
}

export interface QuoteOpaqueLeaf {
  readonly quote: number;
  readonly kind: string;
  readonly syntax: QuoteSourceRange;
  readonly owned: QuoteSourceRange;
}

export interface QuoteModel {
  readonly source: Text;
  readonly quotes: readonly QuoteNode[];
  readonly rows: readonly QuoteBodyRow[];
  readonly opaque: readonly QuoteOpaqueLeaf[];
}
