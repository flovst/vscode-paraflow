import { invertedEffects } from "@codemirror/commands";
import { ensureSyntaxTree } from "@codemirror/language";
import {
  Facet,
  StateEffect,
  StateField,
  type ChangeDesc,
  type EditorState,
  type Extension,
} from "@codemirror/state";
import { createContainerSource } from "../../containerSource";
import { externalSyntaxRanges } from "../../markdownContext";
import { calloutQuoteHeader } from "../callout/sourceModel";
import { codeContextState } from "./context";
import type { CodeRange } from "./model";
import { createCodeDraftCommonExtension } from "./draft";
import type { CodeSyntaxPalette } from "../../codePalette";

export interface CodeBlockOptions {
  readonly wordWrap: boolean;
  readonly lineNumbers: boolean;
  readonly languagePosition: "off" | "top-right" | "bottom-right";
  readonly syntaxPalette?: CodeSyntaxPalette;
}

const defaultOptions: CodeBlockOptions = {
  wordWrap: true,
  lineNumbers: true,
  languagePosition: "bottom-right",
};

export const codeBlockOptions = Facet.define<
  CodeBlockOptions,
  CodeBlockOptions
>({
  combine: (values) => values.at(-1) ?? defaultOptions,
});
export const codeLiveEnabled = Facet.define<boolean, boolean>({
  combine: (values) => values.some(Boolean),
});
export const codeHighlightInSource = Facet.define<boolean, boolean>({
  combine: (values) => values.some(Boolean),
});

export interface CodeVirtualBody {
  readonly anchor: number;
  readonly opening: CodeRange;
  readonly path: readonly {
    readonly kind: "quote" | "list";
    readonly marker: CodeRange;
    readonly prefix: CodeRange | null;
  }[];
}

/** The value is the exact opening line end, never a nearby body position. */
export const registerCodeVirtualBody = StateEffect.define<number>();
export const clearCodeVirtualBodies = StateEffect.define<null>();

function virtualBody(
  state: EditorState,
  anchor: number,
): CodeVirtualBody | null {
  const line = state.doc.lineAt(anchor);
  if (line.to !== anchor) return null;
  const through = state.doc.line(Math.min(line.number + 1, state.doc.lines)).to;
  const tree = ensureSyntaxTree(state, through, 50);
  if (!tree) return null;
  let node = tree.resolveInner(anchor, -1);
  while (node.parent && node.name !== "FencedCode") node = node.parent;
  if (node.name !== "FencedCode") return null;
  const marks = node.getChildren("CodeMark");
  const opening = marks[0];
  if (!opening || state.doc.lineAt(opening.from).from !== line.from)
    return null;
  const closing = marks[1];
  if (
    closing
      ? state.doc.lineAt(closing.from).number !== line.number + 1
      : node.to > line.to
  )
    return null;
  if (
    externalSyntaxRanges(state, tree, through).some(
      (range) => range.from < node.to && node.from < range.to,
    )
  )
    return null;
  const containers = createContainerSource(state.doc, tree, through);
  const path: CodeVirtualBody["path"][number][] = [];
  for (const part of containers.ancestors(node, line)) {
    let owner = node.parent!;
    while (
      owner.from !== part.syntax.from ||
      owner.name !== (part.kind === "quote" ? "Blockquote" : "ListItem")
    )
      owner = owner.parent!;
    if (part.kind === "quote") {
      const callout = calloutQuoteHeader(state.doc, owner);
      if (callout && !callout.header) return null;
    }
    const token =
      part.kind === "quote"
        ? owner.getChild("QuoteMark")!
        : owner.getChild("ListMark")!;
    path.push({
      kind: part.kind,
      marker: { from: token.from, to: token.to },
      prefix:
        part.kind === "quote" && part.prefix
          ? { from: part.prefix.from, to: part.prefix.from + 1 }
          : null,
    });
  }
  return { anchor, opening: { from: opening.from, to: opening.to }, path };
}

function markerSurvives(marker: CodeRange, changes: ChangeDesc): boolean {
  let survives = true;
  changes.iterChangedRanges((from, to) => {
    if (
      (from < marker.to && marker.from < to) ||
      (from === to && marker.from < from && from < marker.to)
    )
      survives = false;
  });
  return survives;
}

function mapBody(
  body: CodeVirtualBody,
  changes: ChangeDesc,
): CodeVirtualBody | null {
  const tokens = [
    body.opening,
    ...body.path.flatMap((part) =>
      part.prefix ? [part.marker, part.prefix] : [part.marker],
    ),
  ];
  if (tokens.some((token) => !markerSurvives(token, changes))) return null;
  const map = (range: CodeRange): CodeRange => ({
    from: changes.mapPos(range.from, 1),
    to: changes.mapPos(range.to, -1),
  });
  return {
    anchor: changes.mapPos(body.anchor, 1),
    opening: map(body.opening),
    path: body.path.map((part) => ({
      ...part,
      marker: map(part.marker),
      prefix: part.prefix ? map(part.prefix) : null,
    })),
  };
}

function sameBody(left: CodeVirtualBody, right: CodeVirtualBody): boolean {
  const sameRange = (a: CodeRange, b: CodeRange) =>
    a.from === b.from && a.to === b.to;
  return (
    left.anchor === right.anchor &&
    sameRange(left.opening, right.opening) &&
    left.path.length === right.path.length &&
    left.path.every((part, index) => {
      const other = right.path[index];
      return (
        part.kind === other.kind &&
        sameRange(part.marker, other.marker) &&
        (part.prefix === null
          ? other.prefix === null
          : other.prefix !== null && sameRange(part.prefix, other.prefix))
      );
    })
  );
}

const restoreVirtualBodies = StateEffect.define<readonly CodeVirtualBody[]>({
  map: (bodies, changes) =>
    bodies.flatMap((body) => {
      const mapped = mapBody(body, changes);
      return mapped ? [mapped] : [];
    }),
});

function selectedVirtualBody(state: EditorState): CodeVirtualBody | null {
  return state.facet(codeLiveEnabled) &&
    state.selection.ranges.length === 1 &&
    state.selection.main.empty
    ? virtualBody(state, state.selection.main.head)
    : null;
}

const virtualBodies = StateField.define<readonly CodeVirtualBody[]>({
  create(state) {
    const body = selectedVirtualBody(state);
    return body ? [body] : [];
  },
  update(value, transaction) {
    if (transaction.effects.some((effect) => effect.is(clearCodeVirtualBodies)))
      return [];
    const restore = transaction.effects
      .filter((effect) => effect.is(restoreVirtualBodies))
      .at(-1);
    if (restore) return restore.value;
    let bodies = transaction.docChanged
      ? value.flatMap((body) => {
          const mapped = mapBody(body, transaction.changes);
          const actual =
            mapped && virtualBody(transaction.state, mapped.anchor);
          return mapped && actual && sameBody(mapped, actual) ? [mapped] : [];
        })
      : value;
    const requested = transaction.effects
      .filter((effect) => effect.is(registerCodeVirtualBody))
      .map((effect) => effect.value);
    if (
      !transaction.docChanged &&
      (transaction.selection ||
        (!transaction.startState.facet(codeLiveEnabled) &&
          transaction.state.facet(codeLiveEnabled)))
    ) {
      const selected = selectedVirtualBody(transaction.state);
      if (selected) requested.push(selected.anchor);
    }
    if (transaction.state.facet(codeLiveEnabled))
      for (const anchor of requested) {
        const body = virtualBody(transaction.state, anchor);
        if (body && !bodies.some((entry) => sameBody(entry, body)))
          bodies = [...bodies, body];
      }
    return bodies;
  },
});

export function codeVirtualBodyAt(
  state: EditorState,
  position: number,
): CodeVirtualBody | null {
  return (
    state
      .field(virtualBodies, false)
      ?.find((body) => body.anchor === position) ?? null
  );
}

let common: Extension | undefined;

export function createCodeBlockCommonExtension(): Extension {
  return (common ??= [
    virtualBodies,
    codeContextState,
    createCodeDraftCommonExtension(),
    invertedEffects.of((transaction) =>
      transaction.docChanged
        ? [restoreVirtualBodies.of(transaction.startState.field(virtualBodies))]
        : [],
    ),
  ]);
}
