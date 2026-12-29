import { editorSearchReveal, searchableDecorations } from "../../searchReveal";
import { diagramKind } from "../../mermaidPreview";
import {
  Facet,
  MapMode,
  Prec,
  StateEffect,
  StateField,
  Transaction,
  type EditorState,
  type Extension,
  type Range,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  WidgetType,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { codeContext } from "./context";
import { codeBlockOptions } from "./state";
import { codeDraftAt } from "./draft";
import { codeBodyText } from "./sourceModel";
import { CODE_BLOCK_STYLE, codeBlockTheme } from "./styles";
import { listContext } from "../structuredList/context";
import { containerPresentation } from "../../containerPresentation";
import { calloutContext } from "../callout/context";
import { paragraphCreatedBodies } from "../paragraph";
import { paragraphPresentationEnabled } from "../paragraph/presentation";
import type { CodeBlock, CodeRange } from "./model";
import {
  externalOwnsLine,
  indexExternalSyntax,
  type ExternalSyntaxIndex,
} from "../structuredList/syntax";

const enabled = Facet.define<boolean, boolean>({
  combine: (values) => values.some(Boolean),
});
const scrollCode = StateEffect.define<{ block: number; offset: number }>();
const scrollOffsets = StateField.define<ReadonlyMap<number, number>>({
  create: () => new Map(),
  update(value, transaction) {
    if (transaction.docChanged)
      value = new Map(
        [...value].flatMap(([block, offset]) => {
          const previous = codeContext(transaction.startState)?.blocks.find(
            (candidate) => candidate.syntax.from === block,
          );
          if (!previous) return [];
          const mapped = transaction.changes.mapPos(
            transaction.startState.doc.lineAt(previous.syntax.from).from,
            1,
            MapMode.TrackAfter,
          );
          if (mapped === null) return [];
          const lineFrom = transaction.state.doc.lineAt(mapped).from;
          const current = codeContext(transaction.state)?.blocks.find(
            (candidate) =>
              candidate.kind === previous.kind &&
              transaction.state.doc.lineAt(candidate.syntax.from).from ===
                lineFrom,
          );
          return current ? [[current.syntax.from, offset] as const] : [];
        }),
      );
    for (const effect of transaction.effects)
      if (effect.is(scrollCode))
        value = new Map(value).set(effect.value.block, effect.value.offset);
    return value;
  },
});
const ownedLines = new WeakMap<EditorState, ExternalSyntaxIndex>();

export function codeBlockScrollChanged(update: ViewUpdate): boolean {
  return (
    update.startState.field(scrollOffsets, false) !==
    update.state.field(scrollOffsets, false)
  );
}

export function codePresentationOwnsLine(
  state: EditorState,
  lineFrom: number,
): boolean {
  if (!state.facet(enabled)) return false;
  let ranges = ownedLines.get(state);
  if (!ranges) {
    const draft = codeDraftAt(state);
    ranges = indexExternalSyntax(
      (codeContext(state)?.blocks ?? [])
        .filter(
          (block) => !draft || block.opening?.mark.from !== draft.mark.from,
        )
        .map((block) => ({
          from: state.doc.lineAt(block.syntax.from).from,
          to: state.doc.lineAt(block.syntax.to).from,
        })),
    );
    ownedLines.set(state, ranges);
  }
  return externalOwnsLine(ranges, { from: lineFrom, to: lineFrom });
}
class CodeLabel extends WidgetType {
  constructor(
    readonly text: string,
    readonly className: string,
  ) {
    super();
  }
  eq(other: CodeLabel) {
    return this.text === other.text && this.className === other.className;
  }
  toDOM(view: EditorView) {
    const span = view.dom.ownerDocument!.createElement("span");
    span.className = this.className;
    span.textContent = this.text;
    span.setAttribute("aria-hidden", "true");
    return span;
  }
  ignoreEvent() {
    return false;
  }
}
class CodeScrollbar extends WidgetType {
  constructor(
    readonly block: number,
    readonly topLevel: boolean,
  ) {
    super();
  }
  eq(other: CodeScrollbar) {
    return this.block === other.block && this.topLevel === other.topLevel;
  }
  toDOM(view: EditorView) {
    const document = view.dom.ownerDocument!;
    const shell = document.createElement("div");
    shell.className = "paraflow-code-scroll-shell";
    shell.setAttribute("data-code-block", String(this.block));
    shell.toggleAttribute("data-top-level", this.topLevel);
    const scroll = document.createElement("div");
    scroll.className = "paraflow-code-scroll";
    scroll.setAttribute("data-code-block", String(this.block));
    scroll.setAttribute("aria-label", "Scroll code horizontally");
    scroll.append(document.createElement("div"));
    scroll.onscroll = () => {
      if (
        (view.state.field(scrollOffsets).get(this.block) ?? 0) !==
        scroll.scrollLeft
      )
        view.dispatch({
          effects: scrollCode.of({
            block: this.block,
            offset: scroll.scrollLeft,
          }),
          annotations: Transaction.addToHistory.of(false),
        });
    };
    shell.append(scroll);
    return shell;
  }
  destroy(dom: HTMLElement) {
    (dom.firstElementChild as HTMLElement).onscroll = null;
  }
}
function selectionClips(view: EditorView) {
  const rows = [
    ...view.dom.querySelectorAll<HTMLElement>(".paraflow-code-row"),
  ].map((row) => {
    const rect = row.getBoundingClientRect();
    const style = view.dom.ownerDocument!.defaultView!.getComputedStyle(row)!;
    return {
      top: rect.top,
      bottom: rect.bottom,
      left: rect.left + Number.parseFloat(style.paddingLeft),
      right: rect.right - Number.parseFloat(style.paddingRight),
    };
  });
  return [
    ...view.scrollDOM.querySelectorAll<HTMLElement>(
      ".cm-selectionLayer, .cm-cursorLayer",
    ),
  ].map((layer) => {
    if (!rows.length) return { layer, path: "", width: "", height: "" };
    const base = layer.getBoundingClientRect();
    const width = view.scrollDOM.clientWidth;
    const height = Math.max(
      view.scrollDOM.clientHeight,
      view.contentDOM.offsetTop + view.contentDOM.scrollHeight,
    );
    const pieces: string[] = [];
    const rectangle = (
      left: number,
      top: number,
      right: number,
      bottom: number,
    ) => {
      if (left < right && top < bottom)
        pieces.push(`M${left} ${top}H${right}V${bottom}H${left}Z`);
    };
    let top = 0;
    for (const row of rows) {
      const rowTop = row.top - base.top;
      const bottom = row.bottom - base.top;
      rectangle(0, top, width, rowTop);
      rectangle(row.left - base.left, rowTop, row.right - base.left, bottom);
      top = bottom;
    }
    rectangle(0, top, width, height);
    return {
      layer,
      path: `path("${pieces.join(" ")}")`,
      width: `${width}px`,
      height: `${height}px`,
    };
  });
}
const scrollMeasure = ViewPlugin.fromClass(
  class {
    readonly measurement: HTMLElement;
    readonly rulers = new Map<number, HTMLElement>();
    revealSelection = false;
    alive = true;
    constructor(readonly view: EditorView) {
      this.measurement = view.dom.ownerDocument!.createElement("div");
      this.measurement.className = "paraflow-code-measurement";
      this.measurement.setAttribute("aria-hidden", "true");
      view.dom.append(this.measurement);
      this.syncRulers();
      this.measure();
    }
    update(update: ViewUpdate) {
      if (
        codeContext(update.startState) !== codeContext(update.state) ||
        codeDraftAt(update.startState) !== codeDraftAt(update.state)
      )
        this.syncRulers();
      if (
        update.docChanged ||
        (update.selectionSet && update.state.selection.main.empty) ||
        update.transactions.some((transaction) => transaction.scrollIntoView)
      )
        this.revealSelection = true;
      if (
        update.docChanged ||
        update.selectionSet ||
        update.viewportChanged ||
        update.geometryChanged ||
        update.startState.facet(codeBlockOptions) !==
          update.state.facet(codeBlockOptions) ||
        codeBlockScrollChanged(update)
      )
        this.measure();
    }
    syncRulers() {
      this.rulers.clear();
      this.measurement.replaceChildren();
      const model = codeContext(this.view.state);
      const draft = codeDraftAt(this.view.state);
      model?.blocks.forEach((block, index) => {
        if (draft && block.opening?.mark.from === draft.mark.from) return;
        const ruler = this.view.dom.ownerDocument!.createElement("div");
        ruler.className = "paraflow-code-ruler";
        ruler.textContent = codeBodyText(model, index);
        this.rulers.set(block.syntax.from, ruler);
        this.measurement.append(ruler);
      });
    }
    measure() {
      this.view.requestMeasure({
        key: this,
        read: (view: EditorView) => {
          const visible = new Map<number, HTMLElement[]>();
          for (const row of view.dom.querySelectorAll<HTMLElement>(
            ".paraflow-code-nowrap",
          )) {
            const block = Number(row.dataset.codeBlock);
            const rows = visible.get(block) ?? [];
            rows.push(row);
            visible.set(block, rows);
          }
          const scrolls = [...visible].map(([block, rows]) => {
            const row = rows[0];
            const scroll = view.dom.querySelector<HTMLElement>(
              `.paraflow-code-scroll[data-code-block="${block}"]`,
            );
            const style =
              view.dom.ownerDocument!.defaultView!.getComputedStyle(row)!;
            const lastRow = rows.at(-1)!;
            const lastStyle =
              view.dom.ownerDocument!.defaultView!.getComputedStyle(lastRow)!;
            // The last rendered row supplies decoration-only paint for the full-width gap.
            const surface = {
              backgroundImage: lastRow.style.getPropertyValue(
                "--paraflow-code-scroll-surface-images",
              ),
              backgroundPosition: lastRow.style.getPropertyValue(
                "--paraflow-code-scroll-surface-positions",
              ),
              backgroundSize: lastRow.style.getPropertyValue(
                "--paraflow-code-scroll-surface-sizes",
              ),
              font: lastStyle.font,
            };
            const left = Number.parseFloat(style.paddingLeft);
            const right = Number.parseFloat(style.paddingRight);
            const width = row.getBoundingClientRect().width - left - right;
            const ruler = this.rulers.get(block)!;
            const font = {
              font: style.font,
              letterSpacing: style.letterSpacing,
              tabSize: style.tabSize,
            };
            const fontChanged =
              ruler.style.font !== font.font ||
              ruler.style.letterSpacing !== font.letterSpacing ||
              ruler.style.tabSize !== font.tabSize;
            const payloadWidth = ruler.getBoundingClientRect().width;
            const overflow = payloadWidth > width;
            // Gecko quantizes scrollLeft. Leave room for the native caret at EOF.
            const extent = overflow ? Math.ceil(payloadWidth) + 2 : width;
            return {
              scroll,
              overflow,
              surface,
              block,
              ruler,
              font,
              fontChanged,
              left,
              right,
              width,
              extent,
              offset: view.state.field(scrollOffsets).get(block) ?? 0,
            };
          });
          let reveal: { block: number; offset: number } | null = null;
          if (
            this.revealSelection &&
            !scrolls.some((value) => value.fontChanged)
          ) {
            this.revealSelection = false;
            const selection = view.state.selection.main;
            const head = selection.head;
            const model = codeContext(view.state);
            const block = model?.blocks.find((block) =>
              block.rows.some(
                (row) => row.body.from <= head && head <= row.body.to,
              ),
            );
            const measured = scrolls.find(
              (value) => value.block === block?.syntax.from,
            );
            const number = block?.rows.findIndex(
              (row) => row.body.from <= head && head <= row.body.to,
            );
            const row =
              block && number !== undefined
                ? view.dom.querySelector<HTMLElement>(
                    `.paraflow-code-row[data-code-block="${block.syntax.from}"][data-code-line="${number + 1}"]`,
                  )
                : null;
            const caret = row && view.coordsAtPos(head, selection.assoc || 1);
            if (measured?.overflow && row && caret) {
              const rect = row.getBoundingClientRect();
              const left = rect.left + measured.left;
              const right = left + measured.width - 1;
              const delta =
                caret.left < left
                  ? Math.floor(caret.left - left)
                  : caret.right > right
                    ? Math.ceil(caret.right - right)
                    : 0;
              const offset = Math.max(
                0,
                Math.min(
                  Math.floor(measured.extent - measured.width),
                  measured.offset + delta,
                ),
              );
              if (offset !== measured.offset)
                reveal = { block: block!.syntax.from, offset };
            }
          }
          return { clips: selectionClips(view), scrolls, reveal };
        },
        write: (measured) => {
          for (const { layer, path, width, height } of measured.clips) {
            layer.style.clipPath = path;
            layer.style.width = width;
            layer.style.height = height;
            layer.style.overflow = path ? "clip" : "";
          }
          for (const value of measured.scrolls) {
            if (value.fontChanged) {
              Object.assign(value.ruler.style, value.font);
              this.measure();
              continue;
            }
            if (value.scroll) {
              const shell = value.scroll.parentElement! as HTMLElement;
              shell.toggleAttribute("data-overflow", value.overflow);
              Object.assign(shell.style, value.surface);
              value.scroll.style.marginLeft = `${value.left}px`;
              value.scroll.style.width = `calc(100% - ${value.left + value.right}px)`;
              (value.scroll.firstElementChild as HTMLElement).style.width =
                `${value.extent}px`;
              value.scroll.scrollLeft = value.offset;
            }
          }
          if (measured.reveal) {
            const state = this.view.state;
            const reveal = measured.reveal;
            queueMicrotask(() => {
              if (this.alive && this.view.state === state) {
                const scroll = measured.scrolls.find(
                  (value) => value.block === reveal.block,
                )?.scroll;
                // Queued native scroll notifications must see the revealed offset.
                let offset = reveal.offset;
                if (scroll) {
                  scroll.scrollLeft = offset;
                  offset = scroll.scrollLeft;
                }
                this.view.dispatch({
                  effects: scrollCode.of({ block: reveal.block, offset }),
                  annotations: Transaction.addToHistory.of(false),
                });
              }
            });
          }
        },
      });
    }
    destroy() {
      this.alive = false;
      this.measurement.remove();
      for (const layer of this.view.scrollDOM.querySelectorAll<HTMLElement>(
        ".cm-selectionLayer, .cm-cursorLayer",
      ))
        for (const property of ["clip-path", "width", "height", "overflow"])
          layer.style.removeProperty(property);
    }
  },
);
// A projected first row starts on the opening fence. Exposing just that
// marker would leave the code background on the wrong line.
function hitsFence(block: CodeBlock, hit: CodeRange) {
  return (block.opening && hit.from <= block.opening.line.to && hit.to > block.opening.line.from) ||
    (block.closing && hit.from < block.closing.line.to && hit.to >= block.closing.line.from);
}

function decorations(state: EditorState): {
  body: DecorationSet;
  clips: DecorationSet;
} {
  const model = codeContext(state);
  if (!model) return { body: Decoration.none, clips: Decoration.none };
  const options = state.facet(codeBlockOptions);
  const hit = state.field(editorSearchReveal, false);
  const draft = codeDraftAt(state);
  const lists = listContext(state)?.model ?? null;
  const callouts = calloutContext(state);
  const editableGaps = state.facet(paragraphPresentationEnabled)
    ? paragraphCreatedBodies(state)
    : [];
  const ranges: Range<Decoration>[] = [];
  const clips: Range<Decoration>[] = [];
  const replace = (from: number, to: number) => {
    if (from < to) ranges.push(Decoration.replace({}).range(from, to));
  };
  const prefix = (from: number, to: number) => {
    const preserved =
      lists?.items
        .map((item) => item.prefix.full)
        .filter((part) => from < part.to && part.from < to) ?? [];
    let start = from;
    for (const part of preserved) {
      replace(start, part.from);
      start = part.to;
    }
    replace(start, to);
  };
  model.blocks.forEach((block, index) => {
    if (draft && block.opening?.mark.from === draft.mark.from) {
      ranges.push(
        Decoration.line({ class: "paraflow-code-draft" }).range(
          block.opening!.line.from,
        ),
      );
      return;
    }
    if (hit && hitsFence(block, hit)) return;
    const previous = model.blocks[index - 1];
    if (
      block.closing &&
      previous?.closing &&
      previous.opening?.mark.from !== draft?.mark.from
    ) {
      const from = previous.closing.line.to;
      const to = block.opening!.line.from;
      if (
        to - from === 2 &&
        !editableGaps.includes(from + 1) &&
        !model.containerLine(index - 1, state.doc.lineAt(from).number).length &&
        !model.containerLine(index, state.doc.lineAt(to).number).length
      )
        ranges.push(
          Decoration.line({ class: "paraflow-code-sibling-gap" }).range(
            from + 1,
          ),
        );
    }
    const language = block.language
      ? model.source.sliceString(block.language.from, block.language.to)
      : "";
    const diagram = diagramKind(language);
    const count = Math.max(1, block.rows.length);
    const digits = String(count).length;
    const first = block.rows[0];
    const last = block.rows.at(-1);
    if (block.opening) {
      prefix(block.opening.line.from, block.opening.mark.from);
      replace(
        block.opening.mark.from,
        first
          ? (first.partialTab?.from ?? first.body.from)
          : block.opening.line.to,
      );
    }
    if (block.closing)
      replace(last?.line.to ?? block.opening!.line.to, block.closing.line.to);
    const addRow = (
      lineFrom: number,
      body: CodeRange,
      number: number,
      path: CodeBlock["rows"][number]["ancestors"],
      partial: CodeBlock["rows"][number]["partialTab"],
      virtual = false,
    ) => {
      const geometry = containerPresentation(lists, path, callouts);
      const numberSlot = options.lineNumbers
        ? `calc(${digits}ch + ${CODE_BLOCK_STYLE.gutterStart} + ${CODE_BLOCK_STYLE.gutterEnd} + 1px)`
        : "0px";
      ranges.push(
        Decoration.line({
          class: `paraflow-code-row${path.length === 0 ? " paraflow-code-top-level" : ""}${diagram ? " paraflow-mermaid-source" : ""}${number === 1 ? " paraflow-code-first" : ""}${number === count ? " paraflow-code-last" : ""}${options.wordWrap ? " paraflow-code-wrap" : " paraflow-code-nowrap"}`,
          attributes: {
            "data-code-block": String(block.syntax.from),
            "data-code-line": String(number),
            "data-code-numbered": String(options.lineNumbers),
            style: `${geometry.style};--paraflow-code-digits:${digits};--paraflow-code-offset:${state.field(scrollOffsets).get(block.syntax.from) ?? 0}px;--paraflow-code-number-slot:${numberSlot}`,
          },
        }).range(lineFrom),
      );
      if (options.lineNumbers)
        ranges.push(
          Decoration.widget({
            widget: new CodeLabel(String(number), "paraflow-code-number"),
            side: -3,
          }).range(partial?.from ?? body.from),
        );
      const from = partial?.from ?? body.from;
      if (from < body.to) {
        // Keep the hidden closing fence beside the text, inside the scrolling wrappers.
        const to =
          number === count && block.closing ? block.closing.line.to : body.to;
        clips.push(
          Decoration.mark({
            class: "paraflow-code-clip",
            inclusiveStart: true,
            inclusiveEnd: true,
          }).range(from, to),
        );
        ranges.push(
          Decoration.mark({
            class: "paraflow-code-body",
            inclusiveStart: true,
            inclusiveEnd: true,
          }).range(from, to),
        );
      } else
        ranges.push(
          Decoration.widget({
            widget: new CodeLabel(
              "",
              `paraflow-code-body${virtual ? " paraflow-code-virtual" : ""}`,
            ),
            side: -1,
          }).range(from),
        );
      if (partial)
        ranges.push(
          Decoration.replace({
            widget: new CodeLabel(
              " ".repeat(partial.residualColumns),
              "paraflow-code-residual",
            ),
          }).range(partial.from, body.from),
        );
    };
    if (!first) {
      const opening = block.opening!;
      const path = model.containerLine(
        index,
        state.doc.lineAt(opening.mark.from).number,
      );
      addRow(
        opening.line.from,
        { from: opening.line.to, to: opening.line.to },
        1,
        path,
        null,
        true,
      );
    } else
      block.rows.forEach((row, number) => {
        const lineFrom =
          number === 0 && block.opening
            ? block.opening.line.from
            : row.line.from;
        if (!(number === 0 && block.opening))
          prefix(row.line.from, row.partialTab?.from ?? row.body.from);
        addRow(lineFrom, row.body, number + 1, row.ancestors, row.partialTab);
      });
    if (!options.wordWrap)
      ranges.push(
        Decoration.widget({
          widget: new CodeScrollbar(
            block.syntax.from,
            (last?.ancestors.length ??
              model.containerLine(
                index,
                state.doc.lineAt(block.syntax.from).number,
              ).length) === 0,
          ),
          block: true,
          inlineOrder: true,
          side: 1,
        }).range(
          block.closing?.line.to ?? last?.line.to ?? block.opening!.line.to,
        ),
      );
  });
  return {
    body: Decoration.set(ranges, true),
    clips: Decoration.set(clips, true),
  };
}
const presentation = StateField.define<{
  body: DecorationSet;
  clips: DecorationSet;
}>({
  create: decorations,
  update(value, tr) {
    const before = tr.startState.field(editorSearchReveal, false);
    const after = tr.state.field(editorSearchReveal, false);
    return codeContext(tr.startState) !== codeContext(tr.state) ||
      (before !== after && codeContext(tr.state)?.blocks.some(block =>
        (before && hitsFence(block, before)) || (after && hitsFence(block, after)))) ||
      codeDraftAt(tr.startState) !== codeDraftAt(tr.state) ||
      tr.startState.field(scrollOffsets, false) !==
        tr.state.field(scrollOffsets) ||
      tr.startState.facet(paragraphPresentationEnabled) !==
        tr.state.facet(paragraphPresentationEnabled) ||
      (tr.state.facet(paragraphPresentationEnabled) &&
        paragraphCreatedBodies(tr.startState) !==
          paragraphCreatedBodies(tr.state)) ||
      tr.startState.facet(codeBlockOptions) !== tr.state.facet(codeBlockOptions)
      ? decorations(tr.state)
      : value;
  },
  provide: (field) => [
    // Token marks must stay inside the shared scrolling body wrapper.
    Prec.lowest(searchableDecorations(field, (value) => value.body)),
    EditorView.outerDecorations.from(field, (value) => value.clips),
  ],
});
export function createCodeBlockPresentationExtension(): Extension {
  return [
    enabled.of(true),
    scrollOffsets,
    presentation,
    scrollMeasure,
    codeBlockTheme,
  ];
}
