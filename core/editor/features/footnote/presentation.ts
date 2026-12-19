import {
  EditorSelection,
  EditorState,
  StateEffect,
  StateField,
  type Extension,
  type Range,
  type Transaction,
  type TransactionSpec,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
} from "@codemirror/view";
import type { FootnoteSourceIndex } from "../../../markdown/footnoteSource";
import { editorBlockDisplay } from "../../blockDisplay";
import {
  createInlineRevealPointerExtension,
  inlineRevealPointerHeld,
} from "../../interaction/inlineReveal";
import { footnoteContext } from "./context";
import {
  createFootnoteNavigationExtension,
  footnoteHitAttributes,
} from "./navigation";
import { footnoteTheme } from "./styles";

const setFocus = StateEffect.define<boolean>();
const focused = StateField.define<boolean>({
  create: () => false,
  update(value, tr) {
    for (const effect of tr.effects)
      if (effect.is(setFocus)) value = effect.value;
    return value;
  },
});
class ReturnWidget extends WidgetType {
  constructor(
    readonly index: FootnoteSourceIndex,
    readonly definition: number,
  ) {
    super();
  }
  eq(other: ReturnWidget) {
    return this.index === other.index && this.definition === other.definition;
  }
  toDOM(view: EditorView): HTMLElement {
    const dom = view.dom.ownerDocument!.createElement("span");
    dom.className = "paraflow-footnote-returns";
    const definition = this.index.definitions[this.definition];
    for (const reference of definition.referenceIndices) {
      const occurrence = this.index.references[reference].occurrence;
      const link = view.dom.ownerDocument!.createElement("span");
      link.className = "paraflow-footnote-return";
      link.tabIndex = 0;
      link.setAttribute("role", "link");
      link.setAttribute(
        "aria-label",
        `Footnote ${definition.rawId}. Return to reference ${occurrence}.`,
      );
      for (const [name, value] of Object.entries(
        footnoteHitAttributes({
          index: this.index,
          kind: "return",
          definition: this.definition,
          occurrence,
        }),
      ))
        link.setAttribute(name, value);
      dom.append(link);
    }
    return dom;
  }
  ignoreEvent(): boolean {
    return false;
  }
  destroy(dom: HTMLElement) {
    dom.replaceChildren();
  }
}
function activeMarkers(
  state: EditorState,
  index: FootnoteSourceIndex | null,
): readonly string[] {
  if (
    !index ||
    !state.field(focused) ||
    state.selection.ranges.length !== 1 ||
    !state.selection.main.empty
  )
    return [];
  const position = state.selection.main.head;
  return [
    ...index.references.flatMap((reference, n) =>
      reference.syntax.from <= position && position <= reference.syntax.to
        ? [`r${n}`]
        : [],
    ),
    ...index.definitions.flatMap((definition, n) =>
      definition.marker.from <= position && position <= definition.marker.to
        ? [`d${n}`]
        : [],
    ),
  ];
}

interface FootnoteParagraphGap {
  readonly lineFrom: number;
  readonly from: number;
  readonly to: number;
  readonly before: number;
  readonly after: number;
}

function footnoteParagraphGaps(
  index: FootnoteSourceIndex | null,
): FootnoteParagraphGap[] {
  if (!index) return [];
  const gaps: FootnoteParagraphGap[] = [];
  for (const { rows } of index.definitions) {
    for (let i = 1; i < rows.length - 1; i++) {
      const before = rows[i - 1];
      const row = rows[i];
      const after = rows[i + 1];
      if (
        !before.editable ||
        !after.editable ||
        before.paragraph?.from === after.paragraph?.from ||
        row.paragraph ||
        row.partialTab ||
        !/^[ \t]*$/.test(index.source.sliceString(row.body.from, row.body.to))
      )
        continue;
      gaps.push({
        lineFrom: row.line.from,
        from: row.body.from,
        to: row.body.to,
        before: before.body.to,
        after: after.body.from,
      });
    }
  }
  return gaps;
}

function filterFootnoteGapSelection(
  transaction: Transaction,
): Transaction | readonly TransactionSpec[] {
  if (
    !transaction.selection ||
    transaction.docChanged ||
    transaction.isUserEvent("undo") ||
    transaction.isUserEvent("redo") ||
    transaction.newSelection.ranges.length !== 1 ||
    !transaction.newSelection.main.empty
  )
    return transaction;
  const range = transaction.newSelection.main;
  const gap = transaction.state
    .field(presentation, false)
    ?.gaps.find(({ from, to }) => from <= range.head && range.head <= to);
  if (!gap) return transaction;
  const forward = range.head >= transaction.startState.selection.main.head;
  return [
    transaction,
    {
      selection: EditorSelection.create([
        EditorSelection.cursor(
          forward ? gap.after : gap.before,
          forward ? 1 : -1,
          range.bidiLevel ?? undefined,
          range.goalColumn,
        ),
      ]),
      sequential: true,
    },
  ];
}

function decorations(
  state: EditorState,
  index: FootnoteSourceIndex | null,
  active: readonly string[],
  gaps: readonly FootnoteParagraphGap[],
): DecorationSet {
  if (!index) return Decoration.none;
  const gapDecoration = Decoration.line({
    class: "paraflow-footnote-paragraph-gap",
  });
  const ranges: Range<Decoration>[] = gaps.map(({ lineFrom }) =>
    gapDecoration.range(lineFrom),
  );
  const mark = (
    from: number,
    to: number,
    className: string,
    attributes?: Record<string, string>,
  ) => {
    if (from < to)
      ranges.push(
        Decoration.mark({ class: className, attributes }).range(from, to),
      );
  };
  const delimiter = (from: number, to: number, revealed: boolean) =>
    mark(
      from,
      to,
      `paraflow-footnote-delimiter${revealed ? "" : " paraflow-footnote-delimiter-hidden"}`,
    );
  index.references.forEach((reference, n) => {
    mark(
      reference.syntax.from,
      reference.syntax.to,
      "paraflow-footnote-reference",
    );
    mark(
      reference.id.from,
      reference.id.to,
      `paraflow-footnote-reference-id${reference.status === "resolved" ? "" : " paraflow-footnote-diagnostic"}`,
      {
        ...footnoteHitAttributes({ index, kind: "reference", reference: n }),
        role: "link",
        tabindex: "0",
        "aria-label":
          reference.status === "resolved"
            ? `Go to footnote ${reference.rawId}.`
            : reference.status === "missing"
              ? `No definition for footnote ${reference.rawId}.`
              : `Multiple definitions for footnote ${reference.rawId}.`,
      },
    );
    delimiter(
      reference.syntax.from,
      reference.id.from,
      active.includes(`r${n}`),
    );
    delimiter(reference.id.to, reference.syntax.to, active.includes(`r${n}`));
  });
  index.definitions.forEach((definition, n) => {
    mark(
      definition.syntax.from,
      definition.syntax.to,
      "paraflow-footnote-definition",
    );
    mark(
      definition.marker.from,
      definition.marker.to,
      "paraflow-footnote-header",
    );
    mark(
      definition.id.from,
      definition.id.to,
      `paraflow-footnote-definition-id${definition.status === "duplicate" ? " paraflow-footnote-diagnostic" : ""}`,
      {
        ...footnoteHitAttributes({ index, kind: "definition", definition: n }),
        ...(definition.status === "resolved" ? {} : { tabindex: "0" }),
        "aria-label":
          definition.status === "orphan"
            ? `No reference for footnote ${definition.rawId}.`
            : definition.status === "duplicate"
              ? `Multiple definitions for footnote ${definition.rawId}.`
              : `Footnote ${definition.rawId}.`,
      },
    );
    const markersVisible =
      !state.facet(editorBlockDisplay).footnoteHideDefinitionMarkers ||
      active.includes(`d${n}`);
    delimiter(definition.marker.from, definition.id.from, markersVisible);
    delimiter(definition.id.to, definition.id.to + 2, markersVisible);
    if (definition.referenceIndices.length)
      ranges.push(
        Decoration.widget({
          widget: new ReturnWidget(index, n),
          side: -1,
        }).range(definition.syntax.to),
      );
  });
  return Decoration.set(ranges, true);
}
const presentation = StateField.define<{
  index: FootnoteSourceIndex | null;
  active: readonly string[];
  gaps: readonly FootnoteParagraphGap[];
  decorations: DecorationSet;
}>({
  create(state) {
    const index = footnoteContext(state),
      active = activeMarkers(state, index);
    const gaps = footnoteParagraphGaps(index);
    return {
      index,
      active,
      gaps,
      decorations: decorations(state, index, active, gaps),
    };
  },
  update(value, tr) {
    const index = footnoteContext(tr.state);
    const active =
      index === value.index &&
      tr.state.field(inlineRevealPointerHeld) &&
      !tr.docChanged &&
      !tr.reconfigured &&
      tr.state.field(focused)
        ? value.active
        : activeMarkers(tr.state, index);
    if (
      index === value.index &&
      tr.startState.facet(editorBlockDisplay).footnoteHideDefinitionMarkers ===
        tr.state.facet(editorBlockDisplay).footnoteHideDefinitionMarkers &&
      active.length === value.active.length &&
      active.every((name, n) => name === value.active[n])
    )
      return value;
    const gaps =
      index === value.index ? value.gaps : footnoteParagraphGaps(index);
    return {
      index,
      active,
      gaps,
      decorations: decorations(tr.state, index, active, gaps),
    };
  },
  provide: (field) =>
    EditorView.decorations.from(field, (value) => value.decorations),
});
export function createFootnotePresentationExtension(
  onError: (error: unknown) => void,
): Extension {
  return [
    createInlineRevealPointerExtension(),
    focused,
    presentation,
    EditorState.transactionFilter.of(filterFootnoteGapSelection),
    footnoteTheme,
    createFootnoteNavigationExtension(onError),
    EditorView.focusChangeEffect.of((_state, focus) => setFocus.of(focus)),
    EditorView.domEventHandlers({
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
