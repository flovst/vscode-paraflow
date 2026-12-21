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
import { firstMathEndingAtOrAfter, type MathRange } from "../../../markdown/mathSource";
import { createContainerSource } from "../../containerSource";
import { mathContext, mathContextState } from "./context";
import { createMathDraftCommonExtension } from "./draft";
import { createMathNavigationExtension } from "./navigation";
export const mathLiveEnabled = Facet.define<boolean, boolean>({
  combine: (values) => values.some(Boolean),
});
export const registerMathVirtualBody = StateEffect.define<number>();
export const clearMathVirtualBodies = StateEffect.define<null>();

interface VirtualBody {
  readonly anchor: number;
  readonly opening: MathRange;
  readonly closing: MathRange;
  readonly path: readonly {
    readonly kind: "quote" | "list";
    readonly marker: MathRange;
    readonly prefix: MathRange | null;
  }[];
}

export function emptyMathBlockAt(state: EditorState, anchor: number) {
  const model = mathContext(state);
  if (!model) return;
  const value = model.expressions[firstMathEndingAtOrAfter(model, anchor)];
  if (value?.display && value.editable && !value.rows.length &&
      state.doc.lineAt(value.opening.from).to === anchor) return value;
}

function bodyAt(state: EditorState, anchor: number): VirtualBody | null {
  const expression = emptyMathBlockAt(state, anchor);
  if (!expression) return null;
  const tree = ensureSyntaxTree(state, state.doc.length, 50);
  if (!tree) return null;
  let node = tree.resolveInner(expression.opening.from, 1);
  while (node.parent && node.name !== "MathBlock") node = node.parent;
  const line = state.doc.lineAt(expression.opening.from);
  const path = createContainerSource(state.doc, tree)
    .ancestors(node, line)
    .map((part) => {
      let owner = node.parent!;
      while (
        owner.from !== part.syntax.from ||
        owner.name !== (part.kind === "quote" ? "Blockquote" : "ListItem")
      )
        owner = owner.parent!;
      const marker = owner.getChild(
        part.kind === "quote" ? "QuoteMark" : "ListMark",
      )!;
      return {
        kind: part.kind,
        marker: { from: marker.from, to: marker.to },
        prefix:
          part.kind === "quote" && part.prefix
            ? { from: part.prefix.from, to: part.prefix.from + 1 }
            : null,
      };
    });
  return {
    anchor,
    opening: expression.opening,
    closing: expression.closing,
    path,
  };
}

function mapBody(body: VirtualBody, changes: ChangeDesc): VirtualBody | null {
  const ranges = [
    body.opening,
    body.closing,
    ...body.path.flatMap((part) =>
      part.prefix ? [part.marker, part.prefix] : [part.marker],
    ),
  ];
  let survives = true;
  changes.iterChangedRanges((from, to) => {
    if (
      ranges.some(
        (range) =>
          (from < range.to && range.from < to) ||
          (from === to && range.from < from && from < range.to),
      )
    )
      survives = false;
  });
  if (!survives) return null;
  const map = (range: MathRange): MathRange => ({
    from: changes.mapPos(range.from, 1),
    to: changes.mapPos(range.to, -1),
  });
  return {
    anchor: changes.mapPos(body.anchor, 1),
    opening: map(body.opening),
    closing: map(body.closing),
    path: body.path.map((part) => ({
      kind: part.kind,
      marker: map(part.marker),
      prefix: part.prefix ? map(part.prefix) : null,
    })),
  };
}

function sameBody(a: VirtualBody, b: VirtualBody): boolean {
  const range = (left: MathRange, right: MathRange) =>
    left.from === right.from && left.to === right.to;
  return (
    a.anchor === b.anchor &&
    range(a.opening, b.opening) &&
    range(a.closing, b.closing) &&
    a.path.length === b.path.length &&
    a.path.every((part, index) => {
      const other = b.path[index];
      return (
        part.kind === other.kind &&
        range(part.marker, other.marker) &&
        (part.prefix === null
          ? other.prefix === null
          : other.prefix !== null && range(part.prefix, other.prefix))
      );
    })
  );
}

function selectedBody(state: EditorState): VirtualBody | null {
  return state.selection.ranges.length === 1 && state.selection.main.empty
    ? bodyAt(state, state.selection.main.head)
    : null;
}

const restoreBodies = StateEffect.define<readonly VirtualBody[]>({
  map: (bodies, changes) =>
    bodies.flatMap((body) => {
      const mapped = mapBody(body, changes);
      return mapped ? [mapped] : [];
    }),
});
const virtualBodies = StateField.define<readonly VirtualBody[]>({
  create(state) {
    const body = selectedBody(state);
    return body ? [body] : [];
  },
  update(value, transaction) {
    if (!transaction.state.facet(mathLiveEnabled)) return [];
    const restored = transaction.effects
      .filter((effect) => effect.is(restoreBodies))
      .at(-1);
    if (restored)
      return restored.value.filter((body) => {
        const actual = bodyAt(transaction.state, body.anchor);
        return actual && sameBody(body, actual);
      });
    if (transaction.effects.some((effect) => effect.is(clearMathVirtualBodies)))
      return [];
    let bodies = transaction.docChanged
      ? value.flatMap((body) => {
          const mapped = mapBody(body, transaction.changes);
          const actual = mapped && bodyAt(transaction.state, mapped.anchor);
          return mapped && actual && sameBody(mapped, actual) ? [mapped] : [];
        })
      : value;
    const requested = transaction.effects
      .filter((effect) => effect.is(registerMathVirtualBody))
      .map((effect) => effect.value);
    if (
      !transaction.docChanged &&
      (transaction.selection || !transaction.startState.facet(mathLiveEnabled))
    ) {
      const selected = selectedBody(transaction.state);
      if (selected) requested.push(selected.anchor);
    }
    for (const anchor of requested) {
      const body = bodyAt(transaction.state, anchor);
      if (body && !bodies.some((entry) => sameBody(entry, body)))
        bodies = [...bodies, body];
    }
    return bodies;
  },
});

export function mathVirtualBodyAt(
  state: EditorState,
  position: number,
): { expression: number; anchor: number } | null {
  const body = state
    .field(virtualBodies, false)
    ?.find((entry) => entry.anchor === position);
  if (!body) return null;
  const model = mathContext(state)!;
  const expression = firstMathEndingAtOrAfter(model, body.anchor);
  const entry = model.expressions[expression];
  if (entry?.opening.from !== body.opening.from || entry.closing.to !== body.closing.to) return null;
  return { expression, anchor: body.anchor };
}
let common: Extension | undefined;
export function createMathCommonExtension(): Extension {
  return (common ??= [
    mathContextState,
    virtualBodies,
    createMathDraftCommonExtension(),
    createMathNavigationExtension(),
    invertedEffects.of((transaction) =>
      transaction.docChanged
        ? [restoreBodies.of(transaction.startState.field(virtualBodies))]
        : [],
    ),
  ]);
}
