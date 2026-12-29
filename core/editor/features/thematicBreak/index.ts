import { searchableDecorations } from "../../searchReveal";
import { syntaxTree } from "@codemirror/language";
import {
  EditorSelection,
  StateField,
  type EditorState,
  type Extension,
  type Range,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  WidgetType,
  type DecorationSet,
} from "@codemirror/view";

import { externalSyntaxRanges } from "../../markdownContext";
import { rawHtmlOwnedPositions } from "../paragraph";

// The rendered rule is based on ParaFlow's 0BSD thematic-break projection.
class ThematicBreakWidget extends WidgetType {
  eq(other: WidgetType): boolean {
    return other instanceof ThematicBreakWidget;
  }

  toDOM(view: EditorView): HTMLElement {
    const rule = view.dom.ownerDocument!.createElement("hr");
    rule.className = "paraflow-thematic-break-rule";
    rule.setAttribute("role", "separator");
    return rule;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

function ruleLines(state: EditorState) {
  const tree = syntaxTree(state);
  const candidates = [];
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling)
    if (node.name === "HorizontalRule") candidates.push(node);
  if (!candidates.length) return [];
  const externalRanges = externalSyntaxRanges(
    state,
    tree,
    candidates.at(-1)!.to,
  );
  const htmlOwned = rawHtmlOwnedPositions(
    state,
    tree,
    candidates.map((node) => node.from),
    externalRanges,
  );
  return candidates
    .filter(
      (node) =>
        !externalRanges.some(
          (range) => range.from <= node.from && node.from <= range.to,
        ) && !htmlOwned.has(node.from),
    )
    .map((node) => state.doc.lineAt(node.from));
}

function ruleDecorations(
  state: EditorState,
  lines: ReturnType<typeof ruleLines>,
): DecorationSet {
  const decorations: Range<Decoration>[] = [];
  for (const { from, to } of lines) {
    const editing = state.selection.ranges.some(
      (range) => range.empty && from < range.head && range.head < to,
    );
    if (editing) {
      decorations.push(
        Decoration.mark({ class: "paraflow-thematic-break-source" }).range(
          from,
          to,
        ),
      );
      continue;
    }
    const selected = state.selection.ranges.some(
      (range) => !range.empty && range.from < to && from < range.to,
    );
    decorations.push(
      Decoration.line({
        class: selected
          ? "paraflow-thematic-break-line paraflow-thematic-break-selected"
          : "paraflow-thematic-break-line",
      }).range(from),
      Decoration.replace({ widget: new ThematicBreakWidget() }).range(from, to),
    );
  }
  return Decoration.set(decorations, true);
}

const ruleProjection = StateField.define({
  create(state) {
    const lines = ruleLines(state);
    return {
      tree: syntaxTree(state),
      lines,
      decorations: ruleDecorations(state, lines),
    };
  },
  update(value, transaction) {
    const tree = syntaxTree(transaction.state);
    const lines =
      transaction.docChanged || tree !== value.tree
        ? ruleLines(transaction.state)
        : value.lines;
    if (lines === value.lines && !transaction.selection) return value;
    return {
      tree,
      lines,
      decorations: ruleDecorations(transaction.state, lines),
    };
  },
  provide: (field) =>
    searchableDecorations(field, (value) => value.decorations),
});

export function createThematicBreakExtension(): Extension {
  return [
    ruleProjection,
    EditorView.mouseSelectionStyle.of((view, event) => {
      const target = (event.target as Element).closest(
        ".paraflow-thematic-break-line",
      );
      if (!target || event.button !== 0 || event.ctrlKey || event.metaKey)
        return null;
      let { from, to } = view.state.doc.lineAt(view.posAtDOM(target));
      let selection = view.state.selection;
      return {
        get(current, extend) {
          const head =
            current === event
              ? null
              : view.posAtCoords(
                  { x: current.clientX, y: current.clientY },
                  false,
                );
          const backwards =
            head === null ? extend && selection.main.anchor > to : head < from;
          const anchor = backwards ? to : from;
          const edge = backwards ? from : to;
          const position =
            head === null || (from <= head && head <= to) ? edge : head;
          return extend
            ? selection.replaceRange(selection.main.extend(position))
            : EditorSelection.single(anchor, position);
        },
        update(update) {
          if (!update.docChanged) return;
          from = update.changes.mapPos(from, 1);
          to = update.changes.mapPos(to, -1);
          selection = selection.map(update.changes);
        },
      };
    }),
    EditorView.baseTheme({
      ".paraflow-thematic-break-rule": {
        display: "inline-block",
        verticalAlign: "middle",
        width: "100%",
        margin: "0",
        border: "0",
        borderTop:
          "1px solid var(--paraflow-rule, color-mix(in srgb, currentColor 20%, transparent))",
      },
      ".paraflow-thematic-break-selected .paraflow-thematic-break-rule": {
        borderTopColor: "var(--paraflow-source-link, LinkText)",
      },
      ".paraflow-thematic-break-source": {
        color: "var(--paraflow-secondary, GrayText)",
      },
    }),
  ];
}
