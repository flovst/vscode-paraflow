import {
  Facet,
  StateField,
  type EditorState,
  type Text,
} from "@codemirror/state";
import { ensureSyntaxTree } from "@codemirror/language";
import type { Tree } from "@lezer/common";
import type { ResourceContext } from "../../../preview/resourceResolver";
import type { HtmlTableSource } from "./htmlSource";
import { buildHtmlTableGrid, type HtmlTableGridResult } from "./htmlGrid";
import {
  admitHtmlTableContent,
  type HtmlTableContent,
  type HtmlTableContentRejection,
} from "./htmlContent";
import { findHtmlTableOwners } from "./htmlOwner";

export const htmlTableResources = Facet.define<
  ResourceContext,
  ResourceContext | null
>({
  combine: (values) => values[0] ?? null,
});
export interface HtmlTableContext {
  readonly source: Text;
  readonly tree: Tree;
  readonly resources: ResourceContext;
  readonly tables: readonly (
    | {
        readonly kind: "table";
        readonly table: HtmlTableSource;
        readonly content: HtmlTableContent;
      }
    | {
        readonly kind: "opaque";
        readonly table: HtmlTableSource;
        readonly stage: "grid";
        readonly reason: Extract<
          HtmlTableGridResult,
          { kind: "opaque" }
        >["reason"];
      }
    | {
        readonly kind: "opaque";
        readonly table: HtmlTableSource;
        readonly stage: "content";
        readonly reason: HtmlTableContentRejection;
      }
  )[];
}
function buildContext(
  state: EditorState,
  previous: HtmlTableContext | null,
): HtmlTableContext | null {
  const resources = state.facet(htmlTableResources);
  if (!resources) return null;
  const tree = ensureSyntaxTree(state, state.doc.length, 50);
  if (!tree) return null;
  if (
    previous?.source === state.doc &&
    previous.tree === tree &&
    previous.resources === resources
  )
    return previous;
  const tables = findHtmlTableOwners(state.doc, tree).map(
    (table): HtmlTableContext["tables"][number] => {
      const built = buildHtmlTableGrid(table);
      if (built.kind === "opaque")
        return { kind: "opaque", table, stage: "grid", reason: built.reason };
      const admitted = admitHtmlTableContent(built.grid, resources);
      return admitted.kind === "opaque"
        ? { kind: "opaque", table, stage: "content", reason: admitted.reason }
        : { kind: "table", table, content: admitted.content };
    },
  );
  return { source: state.doc, tree, resources, tables };
}
export const htmlTableContextState = StateField.define<HtmlTableContext | null>(
  {
    create: (state) => buildContext(state, null),
    update: (value, transaction) => buildContext(transaction.state, value),
  },
);
export function htmlTableContext(state: EditorState): HtmlTableContext | null {
  return state.field(htmlTableContextState, false) ?? null;
}
