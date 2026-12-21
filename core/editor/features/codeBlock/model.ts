import type { Text } from "@codemirror/state";
import type { Tree } from "@lezer/common";
import type { ContainerAncestor } from "../../containerSource";
import type { MathSourceModel } from "../../../markdown/mathSource";

export interface ReadingCodeSource {
  readonly model: CodeBlockModel;
  readonly math: MathSourceModel;
  readonly tree: Tree;
  readonly excluded: readonly CodeRange[];
}

export interface CodeRange {
  readonly from: number;
  readonly to: number;
}

export interface CodeBodyLine {
  readonly line: CodeRange;
  readonly body: CodeRange;
  /** Physical Text line number; logical display numbers use rows index + 1. */
  readonly lineNumber: number;
  readonly ancestors: readonly ContainerAncestor[];
  readonly partialTab: {
    readonly from: number;
    readonly residualColumns: number;
  } | null;
}

export interface CodeFence {
  readonly line: CodeRange;
  readonly mark: CodeRange;
}

export interface CodeBlock {
  readonly kind: "fenced" | "indented";
  readonly syntax: CodeRange;
  readonly opening: CodeFence | null;
  readonly closing: CodeFence | null;
  readonly info: CodeRange | null;
  readonly language: CodeRange | null;
  readonly rows: readonly CodeBodyLine[];
}

export interface CodeBlockModel {
  readonly source: Text;
  readonly blocks: readonly CodeBlock[];
  containerLine(
    block: number,
    lineNumber: number,
  ): readonly ContainerAncestor[];
  continuationPrefix(block: number, lineNumber: number): string;
  listSource(
    block: number,
    ancestorIndex: number,
  ): {
    /** Initial domain origin identifies the existing list input owner. */
    readonly origin: number;
    readonly mark: CodeRange;
    /** An empty first item cannot interrupt this adjacent paragraph. */
    readonly paragraphBefore: boolean;
    /** Column facts start after actual parent prefixes on the initial line. */
    readonly indentColumns: number;
    readonly residualColumns: number;
    readonly leadingColumns: number;
  };
}
