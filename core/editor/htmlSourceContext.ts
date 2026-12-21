import type { Text } from "@codemirror/state";
import { documentText } from "../markdown/documentText";
import type { Tree } from "@lezer/common";
import { buildHtmlSource, type HtmlSourceModel } from "../markdown/htmlSource";

const models = new WeakMap<Text, WeakMap<Tree, HtmlSourceModel>>();

export function htmlSourceModel(doc: Text, tree: Tree): HtmlSourceModel {
  let trees = models.get(doc);
  if (!trees) models.set(doc, (trees = new WeakMap()));
  const existing = trees.get(tree);
  if (existing) return existing;
  const model = buildHtmlSource(tree.topNode, documentText(doc));
  trees.set(tree, model);
  return model;
}
