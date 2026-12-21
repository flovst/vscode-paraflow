import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { StateField, type EditorState } from "@codemirror/state";
import type { Tree } from "@lezer/common";
import { externalSyntaxRanges } from "../../markdownContext";
import { plainBlockChange } from "../../plainBlockChange";
import {
  buildMarkdownTableModel,
  type MarkdownTableModel,
  type TableRange,
} from "./sourceModel";

interface MarkdownTableContext extends MarkdownTableModel {
  // Table projections must use the model's tree before parsing is published.
  readonly tree: Tree;
}

function buildContext(state: EditorState): MarkdownTableContext | null {
  const tree = ensureSyntaxTree(state, state.doc.length, 50);
  return tree
    ? {
        ...buildMarkdownTableModel(
          state.doc,
          tree,
          externalSyntaxRanges(state, tree),
        ),
        tree,
      }
    : null;
}

// A plain edit inside a known paragraph or heading shifts only the source
// offsets of later tables. No lines, cells or container prefixes change.
function shiftTables(
  tables: MarkdownTableModel["tables"],
  from: number,
  delta: number,
) {
  if (!delta || !tables.length || tables[tables.length - 1].syntax.to < from)
    return tables;
  const shift = (range: TableRange) => ({
    from: range.from + delta,
    to: range.to + delta,
  });
  return tables.map((table) =>
    table.syntax.to < from
      ? table
      : {
          ...table,
          syntax: shift(table.syntax),
          separator: shift(table.separator),
          rows: table.rows.map((row) => ({
            ...row,
            syntax: shift(row.syntax),
            cells: row.cells.map((cell) => ({
              syntax: cell.syntax && shift(cell.syntax),
              body: cell.body && shift(cell.body),
            })),
          })),
        },
  );
}

export const tableContextState = StateField.define<MarkdownTableContext | null>(
  {
    create: buildContext,
    update(value, transaction) {
      if (value && transaction.docChanged) {
        const edit = plainBlockChange(transaction);
        if (edit)
          return {
            source: transaction.newDoc,
            tree: syntaxTree(transaction.state),
            tables: shiftTables(value.tables, edit.from, edit.delta),
          };
      }
      return !value ||
        transaction.docChanged ||
        transaction.reconfigured ||
        syntaxTree(transaction.startState) !== syntaxTree(transaction.state)
        ? buildContext(transaction.state)
        : value;
    },
  },
);

export function tableContext(state: EditorState): MarkdownTableContext | null {
  return state.field(tableContextState, false) ?? null;
}
