import type { Range } from "@codemirror/state";
import { Decoration } from "@codemirror/view";
import type { MathSourceModel } from "../../../markdown/mathSource";

const cache = new WeakMap<
  MathSourceModel,
  Map<number, readonly Range<Decoration>[]>
>();

export function mathSourceHighlights(
  model: MathSourceModel,
  index: number,
): readonly Range<Decoration>[] {
  let expressions = cache.get(model);
  if (!expressions) cache.set(model, (expressions = new Map()));
  const previous = expressions.get(index);
  if (previous) return previous;
  const expression = model.expressions[index];
  const ranges: Range<Decoration>[] = [];
  if (!expression.display) {
    const { syntax, opening, closing } = expression;
    const delimiter = Decoration.mark({ class: "paraflow-math-delimiter" });
    ranges.push(
      Decoration.mark({ class: "paraflow-math-inline-source" }).range(
        syntax.from,
        syntax.to,
      ),
      delimiter.range(opening.from, opening.to),
      delimiter.range(closing.from, closing.to),
    );
  }
  for (const row of expression.rows) {
    const source = model.source.sliceString(row.body.from, row.body.to);
    if (source.length)
      ranges.push(
        Decoration.mark({ class: "paraflow-math-source-text" }).range(
          row.body.from,
          row.body.to,
        ),
      );
    // Color only accepted math payloads; this does not recognize formulas.
    for (const token of source.matchAll(
      /\\(?:[a-zA-Z]+|[^\r\n])|%[^\r\n]*|\d+(?:\.\d*)?|\.\d+|[{}[\]^_&=+*/(),;:-]/g,
    )) {
      const text = token[0];
      const name = text.startsWith("\\")
        ? "command"
        : text.startsWith("%")
          ? "comment"
          : /^[\d.]/.test(text)
            ? "number"
            : "punctuation";
      ranges.push(
        Decoration.mark({ class: `paraflow-math-token-${name}` }).range(
          row.body.from + token.index,
          row.body.from + token.index + text.length,
        ),
      );
    }
  }
  expressions.set(index, ranges);
  return ranges;
}
