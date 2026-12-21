import type { Text } from "@codemirror/state";
import type { ContainerAncestor } from "../../containerSource";

/** Character ranges are half-open. Caret membership is defined by body rows. */
export interface SourceRange {
  readonly from: number;
  readonly to: number;
}

export interface ListPrefix {
  readonly kind: "unordered" | "ordered" | "task";
  readonly full: SourceRange;
  readonly outerMarker: SourceRange;
  readonly taskToken: SourceRange | null;
  readonly delimiter: SourceRange | null;
  readonly markerText: string;
  readonly orderedValue: number | null;
  readonly indentText: string;
  readonly separatorText: string;
  readonly indentColumns: number;
  readonly bodyColumn: number;
}

export interface ListItem {
  readonly containerPath: readonly Pick<ContainerAncestor, "kind" | "syntax">[];
  readonly syntax: SourceRange;
  readonly owned: SourceRange;
  readonly syntaxParent: number | null;
  readonly parent: number | null;
  readonly group: number;
  readonly depth: number;
  readonly lineNumber: number;
  readonly prefix: ListPrefix;
  /** Parser continuation width, including a Tab's residual before the source origin. */
  readonly syntaxIndentColumns: number;
  readonly renderedValue: number | null;
}

export interface ListGroup {
  /** Product sibling span; each item's syntax retains the original tree span. */
  readonly owned: SourceRange;
  readonly parent: number | null;
  readonly family: "bullet" | "ordered";
  readonly orderedStart: number | null;
  readonly items: readonly number[];
}

export interface ListBodyRow {
  readonly item: number;
  readonly lineNumber: number;
  readonly line: SourceRange;
  readonly body: SourceRange;
  readonly syntax: SourceRange;
  readonly kind: "marker" | "continuation" | "additional";
}

export interface ListOpaqueLeaf {
  readonly item: number;
  readonly kind: string;
  readonly syntax: SourceRange;
  readonly owned: SourceRange;
}

export interface ListModel {
  readonly containerLine: (
    item: number,
    lineNumber: number,
  ) => ListContainerLine;
  readonly source: Text;
  /** Source preorder gives every item a strictly increasing syntax.from. */
  readonly items: readonly ListItem[];
  readonly groups: readonly ListGroup[];
  readonly foldableItems: ReadonlySet<number>;
  readonly rows: readonly ListBodyRow[];
  readonly opaque: readonly ListOpaqueLeaf[];
}

export interface ListContainerLine {
  readonly item: number;
  readonly line: SourceRange;
  readonly origin: number;
  readonly ancestors: readonly ContainerAncestor[];
}
