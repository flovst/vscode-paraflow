import { searchableDecorations } from "../../searchReveal";
import {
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
import {
  CALLOUT_ICON_GAP,
  CALLOUT_TITLE_LINE_HEIGHT,
  calloutAppearance,
  createCalloutIcon,
} from "./appearance";
import { calloutContext } from "./context";
import type { CalloutSourceIndex } from "./sourceModel";
import {
  calloutFolded,
  calloutFoldRange,
  calloutHiddenRanges,
  runCalloutFoldToggle,
} from "./folding";
import { listContext } from "../structuredList/context";
import { listFoldAnchors, listFoldRange } from "../structuredList/folding";
import {
  createContainerSource,
  type ContainerAncestor,
} from "../../containerSource";
import { containerPresentation } from "../../containerPresentation";
import type { ListModel } from "../structuredList/model";

const cleanups = new WeakMap<HTMLElement, () => void>();

abstract class CalloutWidget extends WidgetType {
  constructor(
    readonly index: CalloutSourceIndex,
    readonly callout: number,
    readonly readonly: boolean,
    readonly onError: (error: unknown) => void,
  ) {
    super();
  }
  eq(other: CalloutWidget): boolean {
    return (
      this.index === other.index &&
      this.callout === other.callout &&
      this.readonly === other.readonly &&
      this.onError === other.onError
    );
  }
  current(view: EditorView, dom: HTMLElement): boolean {
    return (
      dom.isConnected &&
      view.dom.contains(dom) &&
      calloutContext(view.state) === this.index
    );
  }
  listen(dom: HTMLElement, handlers: Record<string, EventListener>): void {
    for (const [type, listener] of Object.entries(handlers))
      dom.addEventListener(type, listener);
    cleanups.set(dom, () => {
      for (const [type, listener] of Object.entries(handlers))
        dom.removeEventListener(type, listener);
    });
  }
  destroy(dom: HTMLElement): void {
    cleanups.get(dom)!();
    cleanups.delete(dom);
  }
  ignoreEvent(): boolean {
    return true;
  }
}

class TypeIconWidget extends WidgetType {
  constructor(readonly rawType: string) {
    super();
  }

  eq(other: TypeIconWidget): boolean {
    return this.rawType === other.rawType;
  }

  toDOM(view: EditorView): HTMLElement {
    const document = view.dom.ownerDocument!;
    const wrapper = document.createElement("span");
    wrapper.className = "paraflow-callout-controls";
    wrapper.contentEditable = "false";
    wrapper.dataset.calloutType = this.rawType;
    wrapper.append(createCalloutIcon(document, this.rawType));
    return wrapper;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class FoldWidget extends CalloutWidget {
  constructor(
    index: CalloutSourceIndex,
    callout: number,
    readonly: boolean,
    onError: (error: unknown) => void,
    readonly folded: boolean,
  ) {
    super(index, callout, readonly, onError);
  }
  eq(other: FoldWidget): boolean {
    return super.eq(other) && this.folded === other.folded;
  }
  toDOM(view: EditorView): HTMLElement {
    const button = view.dom.ownerDocument!.createElement("button");
    button.type = "button";
    button.contentEditable = "false";
    button.className = "paraflow-callout-fold";
    button.setAttribute(
      "aria-label",
      this.folded ? "Expand Callout" : "Collapse Callout",
    );
    button.setAttribute("aria-expanded", String(!this.folded));
    const consume = (event: Event) => event.stopPropagation();
    this.listen(button, {
      mousedown: (event) => {
        event.preventDefault();
        event.stopPropagation();
      },
      keydown: consume,
      keyup: consume,
      beforeinput: consume,
      input: consume,
      click: (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!this.current(view, button)) return;
        try {
          if (runCalloutFoldToggle(view, this.index, this.callout))
            view.focus();
        } catch (error) {
          this.onError(error);
        }
      },
    });
    return button;
  }
}

class DefaultTitleWidget extends CalloutWidget {
  toDOM(view: EditorView): HTMLElement {
    const label = view.dom.ownerDocument!.createElement("span");
    label.className = "paraflow-callout-default-title";
    label.contentEditable = "false";
    label.textContent = this.index.callouts[this.callout].header!.rawType;
    this.listen(label, {
      mousedown: (event) => {
        event.preventDefault();
        event.stopPropagation();
      },
      click: (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (
          !this.current(view, label) ||
          view.state.readOnly ||
          view.composing ||
          view.compositionStarted
        )
          return;
        try {
          view.dispatch({
            selection: {
              anchor: this.index.callouts[this.callout].header!.title.from,
            },
          });
          view.focus();
        } catch (error) {
          this.onError(error);
        }
      },
    });
    return label;
  }
}

interface HeaderGeometry {
  readonly index: CalloutSourceIndex | null;
  readonly lists: ListModel | null;
  readonly headers: Map<
    number,
    { readonly path: readonly ContainerAncestor[]; readonly style: string }
  >;
}

function headerGeometry(
  state: EditorState,
  previous?: HeaderGeometry,
): HeaderGeometry {
  const index = calloutContext(state);
  const lists = listContext(state)?.model ?? null;
  return previous?.index === index && previous.lists === lists
    ? previous
    : { index, lists, headers: new Map() };
}

function decorations(
  state: EditorState,
  onError: (error: unknown) => void,
  geometry: HeaderGeometry,
): DecorationSet {
  const { index, lists } = geometry;
  if (!index?.callouts.length) return Decoration.none;
  const ranges: Range<Decoration>[] = [];
  const hidden = calloutHiddenRanges(state);
  for (const range of hidden)
    ranges.push(
      Decoration.replace({
        block: true,
        inclusiveStart: false,
        inclusiveEnd: true,
      }).range(range.from, range.to),
    );
  const listRanges = lists
    ? listFoldAnchors(state).flatMap((anchor) => {
        const range = listFoldRange(lists, anchor);
        return range ? [range] : [];
      })
    : [];
  const selections = state.selection.ranges;
  const containers = createContainerSource(state.doc, index.tree);
  index.callouts.forEach((callout, n) => {
    const header = callout.header;
    if (!header) return;
    if (
      [...hidden, ...listRanges].some(
        (range) =>
          range.from < header.syntax.from && header.syntax.from <= range.to,
      )
    )
      return;
    const body = calloutFoldRange(callout);
    const foldable =
      !!header.fold &&
      !!body &&
      !listRanges.some(
        (range) => range.from <= body.from && body.to <= range.to,
      );
    const revealed = selections.some((range) =>
      range.empty
        ? header.syntax.from < range.head && range.head < header.syntax.to
        : header.syntax.from <= range.from && range.to <= header.syntax.to,
    );
    if (!revealed) {
      let headerGeometry = geometry.headers.get(n);
      if (!headerGeometry) {
        const path = containers.ancestors(
          index.tree.resolveInner(header.syntax.from, 1),
          callout.headerLine,
        );
        headerGeometry = {
          path,
          style: `${containerPresentation(lists, path, index).style};--paraflow-callout-accent:${calloutAppearance(header.rawType).color}`,
        };
        geometry.headers.set(n, headerGeometry);
      }
      const { path, style } = headerGeometry;
      for (const part of path)
        if (part.kind === "quote" && part.prefix)
          ranges.push(
            Decoration.replace({}).range(part.prefix.from, part.prefix.to),
          );
      ranges.push(
        Decoration.line({
          class: "paraflow-callout-header-projected",
          attributes: {
            style,
          },
        }).range(callout.headerLine.from),
      );
      ranges.push(
        Decoration.replace({
          widget: new TypeIconWidget(header.rawType),
        }).range(header.syntax.from, header.syntax.to),
      );
      if (foldable)
        ranges.push(
          Decoration.widget({
            widget: new FoldWidget(
              index,
              n,
              state.readOnly,
              onError,
              calloutFolded(state, header.syntax.from),
            ),
            side: 2,
          }).range(header.title.to),
        );
    }
    if (
      header.title.from === header.title.to &&
      !revealed &&
      !selections.some(
        (range) =>
          range.empty &&
          callout.headerLine.from <= range.head &&
          range.head <= callout.headerLine.to,
      )
    )
      ranges.push(
        Decoration.widget({
          widget: new DefaultTitleWidget(index, n, state.readOnly, onError),
          side: 1,
        }).range(header.title.from),
      );
  });
  return Decoration.set(ranges, true);
}

export function createCalloutPresentationExtension(
  onError: (error: unknown) => void,
): Extension {
  return [
    StateField.define<{
      geometry: HeaderGeometry;
      decorations: DecorationSet;
    }>({
      create(state) {
        const geometry = headerGeometry(state);
        return { geometry, decorations: decorations(state, onError, geometry) };
      },
      update(value, tr) {
        const geometry = headerGeometry(tr.state, value.geometry);
        return {
          geometry,
          decorations: decorations(tr.state, onError, geometry),
        };
      },
      provide: (field) =>
        searchableDecorations(field, (value) => value.decorations),
    }),
    EditorView.baseTheme({
      ".cm-line.paraflow-callout-header-projected": {
        position: "relative",
        paddingLeft: "var(--paraflow-container-padding)",
        fontWeight: "600",
        color: "var(--paraflow-callout-accent)",
        lineHeight: CALLOUT_TITLE_LINE_HEIGHT,
      },
      ".paraflow-callout-header-projected .paraflow-list-marker": {
        color: "var(--paraflow-foreground, CanvasText)",
        fontWeight: "normal",
      },
      ".paraflow-callout-controls": {
        display: "inline-flex",
        alignItems: "center",
        verticalAlign: "middle",
        marginInlineEnd: CALLOUT_ICON_GAP,
        fontWeight: "normal",
      },
      ".paraflow-callout-icon": {
        width: "1em",
        height: "1em",
        pointerEvents: "none",
        userSelect: "none",
      },
      ".paraflow-callout-fold": {
        font: "inherit",
        lineHeight: "1",
        color: "var(--paraflow-callout-accent)",
        background: "transparent",
        border: "0",
        margin: "0",
        padding: "0",
        display: "inline-flex",
        alignItems: "center",
        gap: ".4em",
        paddingInline: ".25em",
        verticalAlign: "middle",
        blockSize: "1em",
        cursor: "pointer",
      },
      ".paraflow-callout-fold::before": {
        content: '""',
        inlineSize: ".38em",
        blockSize: ".38em",
        borderInlineEnd: "1px solid currentColor",
        borderBlockEnd: "1px solid currentColor",
        transform: "rotate(-45deg)",
        alignSelf: "center",
      },
      '.paraflow-callout-fold[aria-expanded="true"]::before': {
        transform: "translateY(-0.12em) rotate(45deg)",
      },
      '.paraflow-callout-fold[aria-expanded="false"]::after': {
        content: '"…"',
        fontSize: ".8em",
        color: "var(--paraflow-secondary, GrayText)",
      },
      ".paraflow-callout-fold:focus-visible": {
        outline: "2px solid currentColor",
        outlineOffset: "2px",
      },
      ".paraflow-callout-default-title": { cursor: "text" },
    }),
  ];
}
