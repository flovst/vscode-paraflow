import { Prec, StateField, type EditorState } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import { containerPresentation } from "../../containerPresentation";
import {
  paintDiagram,
  diagramKind, diagramLabels, type DiagramKind,
  type DiagramRenderer,
} from "../../mermaidPreview";
import { calloutContext } from "../callout/context";
import { listContext } from "../structuredList/context";
import { codeContext } from "./context";
import { codeBodyText } from "./sourceModel";
import { codeBlockOptions } from "./state";
import { CODE_BLOCK_STYLE } from "./styles";

class DiagramCaption extends WidgetType {
  constructor(readonly kind: DiagramKind) { super(); }
  toDOM(view: EditorView) {
    const caption = view.dom.ownerDocument!.createElement("span");
    caption.className = "paraflow-mermaid-caption";
    caption.textContent = diagramLabels[this.kind] + " </>";
    caption.setAttribute("aria-hidden", "true");
    return caption;
  }
}

class DiagramPreview extends WidgetType {
  constructor(
    readonly source: string,
    readonly kind: DiagramKind,
    readonly bodyFrom: number,
    readonly blockFrom: number,
    readonly geometry: ReturnType<typeof containerPresentation>,
    readonly nested: boolean,
    readonly editing: boolean,
    readonly languageAtBottom: boolean,
    readonly render: DiagramRenderer,
  ) {
    super();
  }

  eq(other: DiagramPreview) {
    return (
      this.source === other.source && this.kind === other.kind &&
      this.bodyFrom === other.bodyFrom &&
      this.blockFrom === other.blockFrom &&
      this.nested === other.nested &&
      this.editing === other.editing &&
      this.languageAtBottom === other.languageAtBottom &&
      this.geometry.style === other.geometry.style &&
      this.geometry.railStyle === other.geometry.railStyle
    );
  }

  toDOM(view: EditorView) {
    const document = view.dom.ownerDocument!;
    if (this.editing) {
      const panel = document.createElement("div");
      panel.className = "paraflow-mermaid-companion";
      const output = document.createElement("div");
      output.className = "paraflow-mermaid-preview paraflow-mermaid-output";
      panel.append(output);
      panel.addEventListener("mousedown", (event) => event.preventDefault());
      this.updatePanel(panel);
      this.renderImage(view, output);
      return panel;
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = "paraflow-mermaid-preview paraflow-mermaid-live";
    button.dataset.codeBlock = String(this.blockFrom);
    button.toggleAttribute("data-mermaid-nested", this.nested);
    button.style.cssText = `${this.geometry.style};${this.geometry.railStyle}`;
    button.setAttribute("aria-label", diagramLabels[this.kind]);
    const code = document.createElement("code");
    code.textContent = this.source;
    button.append(code);
    button.addEventListener("click", () => {
      view.focus();
      view.dispatch({
        selection: { anchor: this.bodyFrom },
        scrollIntoView: true,
        userEvent: "select.pointer",
      });
    });
    this.renderImage(view, button);
    return button;
  }

  updateDOM(panel: HTMLElement, view: EditorView, previous: DiagramPreview) {
    if (
      !this.editing ||
      !previous.editing ||
      this.blockFrom !== previous.blockFrom
    )
      return false;
    this.updatePanel(panel);
    if (this.source !== previous.source || this.kind !== previous.kind)
      this.renderImage(view, panel.firstElementChild as HTMLElement);
    return true;
  }

  private updatePanel(panel: HTMLElement) {
    panel.dataset.codeBlock = String(this.blockFrom);
    panel.toggleAttribute("data-mermaid-nested", this.nested);
    panel.toggleAttribute("data-mermaid-language", this.languageAtBottom);
    panel.style.cssText = `${this.geometry.style};${this.geometry.railStyle}`;
  }

  private renderImage(view: EditorView, output: HTMLElement) {
    paintDiagram(output, this.render, this.kind, this.source, image => {
      if (image) {
        image.draggable = false;
        image.addEventListener("load", () => view.requestMeasure(), {
          once: true,
        });
        output.replaceChildren(image);
      } else if (this.editing) {
        const status = output.ownerDocument!.createElement("span");
        status.setAttribute("role", "status");
        status.textContent = output.ownerDocument.documentElement.lang.startsWith("zh")
          ? `无法预览 ${diagramLabels[this.kind]}，请检查语法` : `Unable to preview ${diagramLabels[this.kind]}. Check the syntax.`;
        output.replaceChildren(status);
      }
      view.requestMeasure();
    });
  }
}

export function createDiagramLiveExtension(render: DiagramRenderer) {
  const decorations = (state: EditorState) => {
    const model = codeContext(state);
    if (!model) return Decoration.none;
    const lists = listContext(state)?.model ?? null;
    const callouts = calloutContext(state);
    const { languagePosition } = state.facet(codeBlockOptions);
    return Decoration.set(
      model.blocks.flatMap((block, index) => {
        if (!block.language || !block.opening || !block.closing || !block.rows.length) return [];
        const kind = diagramKind(model.source.sliceString(block.language.from, block.language.to));
        if (!kind) return [];
        const { from } = block.opening.line;
        const { to } = block.closing.line;
        const editing = state.selection.ranges.some(
          ({ from: start, to: end, empty }) =>
            empty
              ? from <= start && start <= to
              : (from < start && start < to) || (from < end && end < to),
        );
        const first = block.rows[0];
        const geometry = containerPresentation(
          lists,
          first.ancestors,
          callouts,
          to,
        );
        const widget = new DiagramPreview(
          codeBodyText(model, index),
          kind,
          first.body.from,
          block.syntax.from,
          geometry,
          first.ancestors.length > 0,
          editing,
          languagePosition === "bottom-right",
          render,
        );
        if (editing) {
          const companion = Decoration.widget({
            block: true,
            side: 2,
            widget,
          }).range(to);
          if (languagePosition === "top-right") return [companion];
          return [
            Decoration.widget({ widget: new DiagramCaption(kind), side: -4 }).range(
              first.partialTab?.from ?? first.body.from,
            ),
            companion,
          ];
        }
        return [Decoration.replace({ block: true, widget }).range(from, to)];
      }),
      true,
    );
  };
  return [
    Prec.high(
      StateField.define({
        create: decorations,
        update(value, tr) {
          return tr.docChanged ||
            tr.selection ||
            tr.startState.facet(codeBlockOptions) !==
              tr.state.facet(codeBlockOptions) ||
            codeContext(tr.startState) !== codeContext(tr.state)
            ? decorations(tr.state)
            : value;
        },
        provide: (field) => EditorView.decorations.from(field),
      }),
    ),
    EditorView.baseTheme({
      ".paraflow-mermaid-live, .paraflow-mermaid-companion": {
        boxSizing: "border-box",
        width: "100%",
        backgroundImage: "var(--paraflow-container-rail-images, none)",
        backgroundSize: "var(--paraflow-container-rail-sizes, auto)",
        backgroundPosition: "var(--paraflow-container-rail-offsets, 0 0)",
        backgroundRepeat: "no-repeat",
      },
      ".paraflow-mermaid-live": {
        padding: "0 var(--paraflow-card-right, .5em) var(--paraflow-card-bottom, 0px) var(--paraflow-container-padding, .5em)",
        border: 0,
        borderRadius: CODE_BLOCK_STYLE.radius,
        backgroundColor: "transparent",
        cursor: "text",
        userSelect: "none",
        transition: "background-color 150ms ease-in-out",
      },
      ".paraflow-mermaid-live:is(:hover, :focus-visible)": {
        backgroundColor: CODE_BLOCK_STYLE.background,
      },
      ".cm-content .paraflow-mermaid-live, .cm-content .paraflow-mermaid-live *":
        { "&::selection": { backgroundColor: "transparent !important" } },
      ".paraflow-mermaid-live code": {
        display: "block",
        padding: ".5em .7em",
        textAlign: "start",
        whiteSpace: "pre-wrap",
        overflowWrap: "anywhere",
        backgroundColor: "var(--paraflow-code-background, Field)",
      },
      ".paraflow-mermaid-live img, .paraflow-mermaid-output img": {
        maxWidth: "100%",
        height: "auto",
        verticalAlign: "middle",
      },
      ".paraflow-mermaid-caption": {
        position: "absolute",
        insetInlineEnd: "0",
        insetBlockEnd: "100%",
        padding: ".12em .5em",
        font: CODE_BLOCK_STYLE.captionFont,
        color: CODE_BLOCK_STYLE.muted,
        backgroundColor: CODE_BLOCK_STYLE.background,
        userSelect: "none",
        pointerEvents: "none",
      },
      ".paraflow-mermaid-companion[data-mermaid-nested]": {
        paddingLeft: "var(--paraflow-container-padding)",
      },
      ".paraflow-mermaid-output": {
        boxSizing: "border-box",
        minHeight: "2.5em",
        padding: ".4em .5em",
        textAlign: "center",
        border: `1px solid ${CODE_BLOCK_STYLE.border}`,
        borderBlockStart: "0",
        borderEndStartRadius: CODE_BLOCK_STYLE.radius,
        borderEndEndRadius: CODE_BLOCK_STYLE.radius,
        userSelect: "none",
      },
      ".paraflow-mermaid-companion[data-mermaid-language] .paraflow-mermaid-output":
        {
          paddingBlockEnd: "2em",
        },
      ".paraflow-mermaid-output [role=status]": {
        font: CODE_BLOCK_STYLE.captionFont,
        color: CODE_BLOCK_STYLE.muted,
      },
      ".cm-line.paraflow-mermaid-source.paraflow-code-last:has(+ .paraflow-mermaid-companion, + .paraflow-code-scroll-shell + .paraflow-mermaid-companion)::after":
        {
          borderEndStartRadius: "0",
          borderEndEndRadius: "0",
        },
    }),
  ];
}
