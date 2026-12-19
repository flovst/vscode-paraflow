import type { CodeBlockModel } from "./model";
import { finishCodePlan, type CodeChange, type CodeEditPlan } from "./editPlan";
import { codeBodyText } from "./sourceModel";

function validToken(token: string): boolean {
  return !/[\s`~\p{Cc}\p{Cf}]/u.test(token);
}

export function planCodeLanguage(
  model: CodeBlockModel,
  block: number,
  token: string | null,
): CodeEditPlan | null {
  const code = model.blocks[block];
  const first = code.rows[0];
  const caret = first
    ? (first.partialTab?.from ?? first.body.from)
    : code.opening!.line.to;
  if (token === null) return finishCodePlan([], caret);
  if (!validToken(token)) return null;

  if (code.kind === "fenced") {
    const language = code.language;
    const current = language
      ? model.source.sliceString(language.from, language.to)
      : "";
    if (!validToken(current)) return null;
    if (current === token) return finishCodePlan([], caret);
    if (
      token === "" &&
      language &&
      /\S/.test(model.source.sliceString(language.to, code.info!.to))
    )
      return null;
    const from = language?.from ?? code.opening!.mark.to;
    const to = language?.to ?? from;
    return finishCodePlan([{ from, to, insert: token }], from + token.length);
  }

  if (token === "") return finishCodePlan([], caret);
  const payload = codeBodyText(model, block);
  const longest = [...payload.matchAll(/`+/g)].reduce(
    (width, match) => Math.max(width, match[0].length),
    0,
  );
  const fence = "`".repeat(Math.max(3, longest + 1));
  let openingPrefix = "";
  let continuation = "";
  first.ancestors.forEach((part, index) => {
    if (part.kind === "quote") {
      // A quote Tab becomes fence indentation on an opening line. Normalize only
      // this explicit conversion so the fence cannot consume payload columns.
      openingPrefix += "> ";
      continuation += "> ";
    } else {
      const list = model.listSource(block, index);
      const createdHere =
        model.source.lineAt(list.mark.from).number === first.lineNumber;
      const marker = model.source.sliceString(list.mark.from, list.mark.to);
      const indent = list.indentColumns;
      // Materialize shared Tab columns before a new marker, retaining the
      // owner's width so untouched sibling lines keep their container meaning.
      const leading = list.leadingColumns + list.residualColumns;
      openingPrefix += createdHere
        ? " ".repeat(leading) +
          marker +
          " ".repeat(indent - leading - marker.length)
        : " ".repeat(indent);
      continuation += " ".repeat(indent);
    }
  });
  const opening = openingPrefix + fence + token;
  // Retain payload source ranges so native history can map both directions
  // without collapsing body selections into the generated fence envelope.
  const changes: CodeChange[] = code.rows.flatMap((row, index) => {
    const prefix = (index === 0 ? opening + "\n" : "") + continuation;
    const replacement = {
      from: row.line.from,
      to: row.partialTab?.from ?? row.body.from,
      insert: prefix,
    };
    return row.partialTab
      ? [
          replacement,
          {
            from: row.partialTab.from,
            to: row.body.from,
            insert: " ".repeat(row.partialTab.residualColumns),
          },
        ]
      : [replacement];
  });
  const end = code.rows[code.rows.length - 1].line.to;
  if (end < model.source.length)
    changes.push({
      from: end + 1,
      to: end + 1,
      insert: continuation + fence + "\n",
    });
  else
    changes.push({ from: end, to: end, insert: "\n" + continuation + fence });
  return finishCodePlan(
    changes,
    first.line.from + opening.length + 1 + continuation.length,
  );
}
