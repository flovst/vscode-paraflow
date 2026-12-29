import { searchableDecorations } from "../../searchReveal";
import {
  Facet,
  EditorSelection,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
  type Line,
  type Range,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
} from "@codemirror/view";
import {
  firstMathEndingAtOrAfter,
  mathBodyAt,
  type MathSourceModel,
} from "../../../markdown/mathSource";
import { editorBlockDisplay } from "../../blockDisplay";
import { plainBlockChange } from "../../plainBlockChange";
import { mathRenders, type MathRender } from "./renders";
import { createContainerSource } from "../../containerSource";
import { containerPresentation } from "../../containerPresentation";
import { calloutSourceIndex } from "../callout/sourceModel";
import {
  createInlineRevealPointerExtension,
  inlineRevealPointerHeld,
} from "../../interaction/inlineReveal";
import { listContext } from "../structuredList/context";
import { mathContext } from "./context";
import { mathVirtualBodyAt, registerMathVirtualBody } from "./state";
import { mathTheme } from "./styles";
import { mathSourceHighlights } from "./highlight";
import { mathSourceCaretAt } from "./sourceCaret";
import {
  externalOwnsLine,
  indexExternalSyntax,
  type ExternalSyntaxIndex,
} from "../structuredList/syntax";

interface MathBlockStyles {
  rows: readonly string[];
  preview: string;
}
const geometryCache = new WeakMap<MathSourceModel, readonly (MathBlockStyles | undefined)[]>();
function containerStyles(state: EditorState, model: MathSourceModel) {
  let styles = geometryCache.get(model);
  if (!styles) {
    // The published viewport tree can still be shorter than the math model.
    const { tree } = model;
    const lists = listContext(state)?.model ?? null;
    styles = model.expressions.map((expression) => {
      if (!expression.display || !expression.editable) return;
      const containers = createContainerSource(state.doc, tree);
      const callouts = calloutSourceIndex(state.doc, tree);
      let node = tree.resolveInner(expression.opening.from, 1);
      while (node.parent && node.name !== "MathBlock") node = node.parent;
      const opening = state.doc.lineAt(expression.opening.from);
      const style = (line: Line, blockEnd?: number) => {
        const geometry = containerPresentation(
          lists, containers.ancestors(node, line), callouts, blockEnd,
        );
        return `${geometry.style};${geometry.railStyle}`;
      };
      const rows = [
        style(opening),
        ...expression.rows.map((row) => style(state.doc.line(row.lineNumber))),
        style(state.doc.lineAt(expression.closing.from)),
      ];
      // In edit mode the preview follows the closing fence and owns the bottom inset.
      const preview = callouts.callouts.length ? style(opening, expression.syntax.to) : rows[0];
      return { rows, preview };
    });
    geometryCache.set(model, styles);
  }
  return styles;
}
export function mathRenderDOM(
  document: Document,
  render: MathRender,
  className = "",
): HTMLElement {
  const dom = document.createElement("span");
  dom.className = `paraflow-math-render ${className}`;
  dom.dataset.mathSource = render.source;
  dom.style.counterReset = `katexEqnNo ${render.numberBefore} mmlEqnNo ${render.numberBefore}`;
  dom.innerHTML = render.html;
  return dom;
}

const setFocus = StateEffect.define<boolean>();
const enabled = Facet.define<boolean, boolean>({
  combine: (values) => values.some(Boolean),
});
const focused = StateField.define<boolean>({
  create: () => false,
  update(value, tr) {
    for (const effect of tr.effects)
      if (effect.is(setFocus)) value = effect.value;
    return value;
  },
});

const ownedLines = new WeakMap<EditorState, ExternalSyntaxIndex>();

/** Only canonical editable display facts own container line projection. */
export function mathPresentationOwnsLine(
  state: EditorState,
  from: number,
): boolean {
  if (!state.facet(enabled)) return false;
  let ranges = ownedLines.get(state);
  if (!ranges) {
    ranges = indexExternalSyntax(
      (mathContext(state)?.expressions ?? [])
        .filter((expression) => expression.editable && expression.display)
        .map((expression) => ({
          from: state.doc.lineAt(expression.opening.from).from,
          to: state.doc.lineAt(expression.closing.to).from,
        })),
    );
    ownedLines.set(state, ranges);
  }
  return externalOwnsLine(ranges, { from, to: from });
}
/** Cross-line inline replacements contain subsequent container prefixes. */
export function mathPresentationHidesRange(
  state: EditorState,
  from: number,
  to: number,
): boolean {
  const presentation = state.field(mathPresentation, false);
  const model = mathContext(state);
  if (!presentation || !model) return false;
  for (let i = firstMathEndingAtOrAfter(model, to); i < model.expressions.length; i++) {
    const value = model.expressions[i];
    if (value.syntax.from > from) break;
    if (!value.display && value.rows.length > 1 && !presentation.active.includes(i)) return true;
  }
  return false;
}

function activeExpressions(state: EditorState): readonly number[] {
  const model = mathContext(state);
  if (!model || !state.field(focused) || state.selection.ranges.length !== 1)
    return [];
  const { from, to, empty } = state.selection.main;
  const first = mathBodyAt(model, from)?.expression;
  const block = empty
    ? first ?? mathVirtualBodyAt(state, from)?.expression
    : first !== undefined && first === mathBodyAt(model, to)?.expression
      ? first
      : undefined;
  const active: number[] = [];
  // A shared edge can reveal both adjacent inline expressions.
  for (const position of empty ? [from] : [from, to]) {
    for (
      let index = firstMathEndingAtOrAfter(model, position);
      index < model.expressions.length;
      index++
    ) {
      const expression = model.expressions[index];
      if (expression.syntax.from > position) break;
      if (
        expression.editable &&
        (!expression.display || index === block) &&
        active.at(-1) !== index
      )
        active.push(index);
    }
  }
  return active;
}

class MathWidget extends WidgetType {
  constructor(
    readonly render: MathRender,
    readonly expression: number,
    readonly companion: boolean,
    readonly display: boolean,
    readonly containerStyle = "",
  ) {
    super();
  }
  eq(other: MathWidget): boolean {
    return (
      this.render === other.render &&
      this.expression === other.expression &&
      this.companion === other.companion &&
      this.display === other.display &&
      this.containerStyle === other.containerStyle
    );
  }
  toDOM(view: EditorView): HTMLElement {
    const document = view.dom.ownerDocument!;
    const dom = mathRenderDOM(
      document,
      this.render,
      this.companion
        ? "paraflow-math-companion"
        : this.display
          ? "paraflow-math-display"
          : "paraflow-math-inline",
    );
    if (this.companion) {
      const shell = document.createElement("div");
      shell.className = "paraflow-math-companion-shell";
      shell.style.cssText = this.containerStyle;
      shell.append(dom);
      shell.addEventListener("mousedown", keepFocus);
      shell.addEventListener("pointerdown", keepFocus);
      return shell;
    }
    if (
      this.display &&
      mathContext(view.state)!.expressions[this.expression].editable
    )
      dom.dataset.mathEditable = "";
    dom.addEventListener(
      "mousedown",
      (this.down = (event) => {
        const pointer = event as MouseEvent;
        this.start = { x: pointer.clientX, y: pointer.clientY };
      }),
    );
    dom.addEventListener(
      "click",
      (this.click = (event) => {
        const click = event as MouseEvent;
        if (
          click.button !== 0 ||
          click.shiftKey ||
          click.ctrlKey ||
          click.metaKey ||
          click.altKey ||
          click.detail > 1
        )
          return;
        if (
          this.start &&
          (Math.abs(click.clientX - this.start.x) > 4 ||
            Math.abs(click.clientY - this.start.y) > 4)
        )
          return;
        const expression = mathContext(view.state)!.expressions[
          this.expression
        ];
        if (!expression.editable) return;
        const first = expression.rows[0];
        const position = first
          ? (first.partialTab?.from ?? first.body.from)
          : view.state.doc.lineAt(expression.opening.from).to;
        click.preventDefault();
        view.focus();
        view.dispatch({
          selection: { anchor: position },
          effects: [
            setFocus.of(view.hasFocus),
            ...(!first ? [registerMathVirtualBody.of(position)] : []),
          ],
          userEvent: "select.pointer",
        });
      }),
    );
    return dom;
  }
  private click?: EventListener;
  private down?: EventListener;
  private start?: { x: number; y: number };
  ignoreEvent(event: Event): boolean {
    return this.companion || event.type === "click";
  }
  destroy(dom: HTMLElement): void {
    if (this.click) dom.removeEventListener("click", this.click);
    if (this.down) dom.removeEventListener("mousedown", this.down);
    dom.removeEventListener("mousedown", keepFocus);
    dom.removeEventListener("pointerdown", keepFocus);
    dom.replaceChildren();
  }
}
function keepFocus(event: Event): void {
  event.preventDefault();
}

function decorations(
  state: EditorState,
  active: readonly number[],
): DecorationSet {
  const model = mathContext(state);
  if (!model?.expressions.length) return Decoration.none;
  const renders = mathRenders(state, model);
  const ranges: Range<Decoration>[] = [];
  const lists = listContext(state)?.model ?? null;
  const styles = containerStyles(state, model);
  const replace = (from: number, to: number) => {
    if (from < to) ranges.push(Decoration.replace({}).range(from, to));
  };
  const prefix = (from: number, to: number) => {
    let start = from;
    for (const part of lists?.items
      .map((item) => item.prefix.full)
      .filter((part) => from < part.to && part.from < to) ?? []) {
      replace(start, part.from);
      start = part.to;
    }
    replace(start, to);
  };
  model.expressions.forEach((expression, index) => {
    if (active.includes(index))
      ranges.push(...mathSourceHighlights(model, index));
    if (!expression.display || !expression.editable) {
      if (!active.includes(index))
        ranges.push(
          Decoration.replace({
            widget: new MathWidget(
              renders[index],
              index,
              false,
              expression.display,
            ),
          }).range(expression.syntax.from, expression.syntax.to),
        );
      return;
    }
    const opening = state.doc.lineAt(expression.opening.from),
      closing = state.doc.lineAt(expression.closing.to);
    const rowStyle = (
      lineFrom: number,
      style: string,
      number?: number,
      fence?: "open" | "close",
    ) => {
      ranges.push(
        Decoration.line({
          class: [
            "paraflow-math-block",
            ...(number !== undefined ||
            (fence === "open" && !expression.rows.length)
              ? ["paraflow-math-source-row"]
              : []),
            ...(fence ? ["paraflow-math-fence-row"] : []),
          ].join(" "),
          attributes: {
            style: `${style};--paraflow-math-digits:${String(expression.rows.length).length}`,
            ...(fence ? { "data-math-fence": fence } : {}),
            ...(number === undefined
              ? {}
              : { "data-math-line": String(number) }),
          },
        }).range(lineFrom),
      );
    };
    const { rows, preview } = styles[index]!;
    prefix(opening.from, expression.opening.from);
    if (!active.includes(index)) {
      rowStyle(opening.from, rows[0]);
      ranges.push(
        Decoration.replace({
          widget: new MathWidget(renders[index], index, false, true),
        }).range(expression.syntax.from, expression.syntax.to),
      );
      return;
    }
    rowStyle(opening.from, rows[0], undefined, "open");
    rowStyle(closing.from, rows.at(-1)!, undefined, "close");
    prefix(closing.from, expression.closing.from);
    ranges.push(
      Decoration.replace({ widget: new MathFence() }).range(
        expression.opening.from,
        opening.to,
      ),
      Decoration.replace({ widget: new MathFence() }).range(
        expression.closing.from,
        closing.to,
      ),
      Decoration.widget({ widget: mathSourceCaption, side: -1 }).range(
        expression.opening.from,
      ),
    );
    expression.rows.forEach((row, number) => {
      prefix(row.line.from, row.partialTab?.from ?? row.body.from);
      rowStyle(row.line.from, rows[number + 1], number + 1);
      if (row.partialTab)
        ranges.push(
          Decoration.replace({
            widget: new MathResidual(row.partialTab.residualColumns),
          }).range(row.partialTab.from, row.body.from),
        );
    });
    ranges.push(
      Decoration.widget({
        widget: new MathWidget(
          renders[index],
          index,
          true,
          true,
          preview,
        ),
        block: true,
        side: 1,
      }).range(closing.to),
    );
  });
  return Decoration.set(ranges, true);
}

class MathFence extends WidgetType {
  toDOM(view: EditorView): HTMLElement {
    const dom = view.dom.ownerDocument!.createElement("span");
    dom.className = "paraflow-math-fence";
    dom.contentEditable = "false";
    dom.setAttribute("aria-hidden", "true");
    dom.textContent = "$$";
    return dom;
  }
}

const mathSourceCaption = new (class extends WidgetType {
  toDOM(view: EditorView): HTMLElement {
    const dom = view.dom.ownerDocument!.createElement("span");
    dom.className = "paraflow-math-source-caption";
    dom.setAttribute("aria-hidden", "true");
    return dom;
  }
})();

class MathResidual extends WidgetType {
  constructor(readonly columns: number) {
    super();
  }
  eq(other: MathResidual): boolean {
    return other.columns === this.columns;
  }
  toDOM(view: EditorView): HTMLElement {
    const dom = view.dom.ownerDocument!.createElement("span");
    dom.textContent = " ".repeat(this.columns);
    return dom;
  }
}

export const mathPresentation = StateField.define<{
  active: readonly number[];
  decorations: DecorationSet;
}>({
  create(state) {
    const active = activeExpressions(state);
    return { active, decorations: decorations(state, active) };
  },
  update(value, tr) {
    const held = tr.state.field(inlineRevealPointerHeld);
    const model = mathContext(tr.state);
    let active = activeExpressions(tr.state);
    if (
      model &&
      model === mathContext(tr.startState) &&
      held &&
      !tr.docChanged &&
      !tr.reconfigured &&
      tr.state.field(focused)
    ) {
      // Changing the source layout mid-drag moves the targets under the pointer.
      active = value.active;
    }
    if (
      tr.startState.facet(editorBlockDisplay).math === tr.state.facet(editorBlockDisplay).math &&
      active.length === value.active.length &&
      active.every((index, n) => index === value.active[n])
    ) {
      const previous = mathContext(tr.startState);
      if (model === previous) return value;
      if (previous && model && plainBlockChange(tr))
        return { active, decorations: value.decorations.map(tr.changes) };
    }
    if (model?.expressions.length) mathRenders(tr.state, model, mathContext(tr.startState));
    return { active, decorations: decorations(tr.state, active) };
  },
  provide: (field) =>
    searchableDecorations(field, (value) => value.decorations),
});

export function createMathPresentationExtension(): Extension {
  return [
    enabled.of(true),
    createInlineRevealPointerExtension(),
    focused,
    mathPresentation,
    mathTheme,
    EditorView.mouseSelectionStyle.of((view, event) => {
      if (
        event.button !== 0 ||
        event.shiftKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.detail > 1
      )
        return null;
      const source = mathSourceCaretAt(view, event.clientX, event.clientY);
      let anchor: number;
      if (source) {
        anchor = source.head;
      } else {
        const target = (event.target as Element).closest(
          ".paraflow-math-display",
        );
        if (!target) return null;
        const position = view.posAtDOM(target);
        const expression = mathContext(view.state)!.expressions.find(
          (value) =>
            value.display &&
            value.syntax.from <= position &&
            position <= value.syntax.to,
        )!;
        if (!expression.editable) return null;
        const first = expression.rows[0];
        anchor =
          first?.partialTab?.from ??
          first?.body.from ??
          view.state.doc.lineAt(expression.opening.from).to;
        if (!first)
          view.dispatch({ effects: registerMathVirtualBody.of(anchor) });
      }
      return {
        get(current) {
          if (current === event)
            return EditorSelection.create([
              EditorSelection.cursor(anchor, source?.assoc),
            ]);
          const cursor = mathSourceCaretAt(
            view,
            current.clientX,
            current.clientY,
          );
          const { clientX: x, clientY: y } = current;
          const document = view.dom.ownerDocument!;
          // The open companion can leave CodeMirror's height map on the
          // neighboring structural gap even while Gecko is hitting visible text.
          const hit = cursor ? null : document.caretPositionFromPoint(x, y);
          const text = hit?.offsetNode;
          const head =
            cursor?.head ??
            (hit &&
            text?.nodeType === 3 &&
            text.parentElement?.closest(".cm-content, [contenteditable]") ===
              view.contentDOM
              ? view.posAtDOM(text, hit.offset)
              : view.posAtCoords({ x, y }, false)!);
          return EditorSelection.create([
            EditorSelection.range(
              anchor,
              head,
              undefined,
              undefined,
              cursor?.assoc,
            ),
          ]);
        },
        update(update) {
          anchor = update.changes.mapPos(anchor);
        },
      };
    }),
    EditorView.focusChangeEffect.of((_state, focus) => setFocus.of(focus)),
    EditorView.domEventHandlers({
      mousedown(event, view) {
        const pointer = event as MouseEvent;
        const target = pointer.target as Element;
        const row = target.closest(".paraflow-math-fence-row");
        if (
          !row ||
          pointer.button !== 0 ||
          target.closest(".paraflow-list-marker")
        )
          return false;
        event.preventDefault();
        if (
          !pointer.shiftKey &&
          !pointer.ctrlKey &&
          !pointer.metaKey &&
          !pointer.altKey
        ) {
          const { state } = view;
          const opening = row.getAttribute("data-math-fence") === "open";
          const line = state.doc.lineAt(view.posAtDOM(row));
          const expression = mathContext(state)!.expressions.find((value) => {
            const fence = opening ? value.opening : value.closing;
            return (
              value.display && line.from <= fence.from && fence.from <= line.to
            );
          })!;
          const first = expression.rows[0];
          const edge = opening
            ? (first?.partialTab?.from ?? first?.body.from)
            : expression.rows.at(-1)?.body.to;
          const position = edge ?? state.doc.lineAt(expression.opening.from).to;
          view.dispatch({
            selection: EditorSelection.cursor(position, opening ? 1 : -1),
            effects:
              edge === undefined ? registerMathVirtualBody.of(position) : [],
            userEvent: "select.pointer",
            scrollIntoView: true,
          });
        }
        return true;
      },
      focus(_event, view) {
        view.dispatch({ effects: setFocus.of(view.hasFocus) });
      },
      blur(_event, view) {
        view.dispatch({ effects: setFocus.of(false) });
      },
    }),
    ViewPlugin.define((view) => {
      let alive = true;
      const sync = () => {
        if (alive && view.state.field(focused) !== view.hasFocus)
          view.dispatch({ effects: setFocus.of(view.hasFocus) });
      };
      const blur = () => {
        if (view.state.field(focused))
          view.dispatch({ effects: setFocus.of(false) });
      };
      const window = view.dom.ownerDocument!.defaultView!;
      window.addEventListener("blur", blur);
      window.addEventListener("focus", sync);
      queueMicrotask(sync);
      return {
        destroy() {
          alive = false;
          window.removeEventListener("blur", blur);
          window.removeEventListener("focus", sync);
        },
      };
    }),
  ];
}
