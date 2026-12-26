import { isolateHistory } from "@codemirror/commands";
import {
  Text,
  Transaction,
  type EditorSelection,
  type Extension,
} from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { codeLanguageIcon, codeLanguageSuggestions } from "../../codeLanguages";
import { codeContext } from "./context";
import { codeDraftAt } from "./draft";
import { planCodeLanguage } from "./languagePlan";
import type { CodeBlockModel } from "./model";
import { codeBodyAt } from "./sourceModel";
import { codeBlockOptions, codeVirtualBodyAt } from "./state";
import { setHistorySelection } from "../../interaction/historySelection";
import { CODE_BLOCK_STYLE } from "./styles";

interface Target {
  readonly model: CodeBlockModel;
  readonly block: number;
}

interface LanguageInput extends Target {
  readonly selection: EditorSelection;
  readonly input: HTMLInputElement;
}

let languageListId = 0;

function selectedCode(view: EditorView): Target | null {
  const model = codeContext(view.state);
  if (!model || view.state.selection.ranges.length !== 1) return null;
  const selection = view.state.selection.main;
  const start = codeBodyAt(model, selection.anchor);
  const end = codeBodyAt(model, selection.head);
  let block = start && end && start.block === end.block ? start.block : -1;
  if (
    block < 0 &&
    selection.empty &&
    codeVirtualBodyAt(view.state, selection.head)
  )
    block = model.blocks.findIndex(
      (code) => !code.rows.length && code.opening?.line.to === selection.head,
    );
  if (block < 0) return null;
  const draft = codeDraftAt(view.state);
  if (draft && model.blocks[block].opening?.mark.from === draft.mark.from)
    return null;
  return { model, block };
}

function sameTarget(left: Target, right: Target): boolean {
  const a = left.model.blocks[left.block];
  const b = right.model.blocks[right.block];
  if (
    a.kind !== b.kind ||
    a.syntax.from !== b.syntax.from ||
    a.syntax.to !== b.syntax.to ||
    a.opening?.mark.from !== b.opening?.mark.from ||
    a.opening?.mark.to !== b.opening?.mark.to
  )
    return false;
  const path = (target: Target) => {
    const code = target.model.blocks[target.block];
    const line =
      code.rows[0]?.lineNumber ??
      target.model.source.lineAt(code.opening!.line.from).number;
    return target.model.containerLine(target.block, line);
  };
  const first = path(left);
  const second = path(right);
  return (
    first.length === second.length &&
    first.every((part, index) => {
      const other = second[index];
      return (
        part.kind === other.kind &&
        part.syntax.from === other.syntax.from &&
        part.syntax.to === other.syntax.to
      );
    })
  );
}

export function createCodeLanguageControlExtension(
  onError: (error: unknown) => void,
): Extension {
  return [
    ViewPlugin.fromClass(
      class {
        private overlay: HTMLDivElement | null = null;
        private target: Target | null = null;
        private session: LanguageInput | null = null;
        private cleanup: (() => void)[] = [];
        private destroyed = false;
        private readonly focus = () => this.render();
        private readonly blur = (event: FocusEvent) => {
          if (
            !this.session &&
            !this.overlay?.contains(event.relatedTarget as Node | null)
          )
            this.render();
        };

        constructor(private view: EditorView) {
          view.contentDOM.addEventListener("focus", this.focus);
          view.contentDOM.addEventListener("blur", this.blur);
          this.render();
        }

        update(update: ViewUpdate): void {
          const target = selectedCode(this.view);
          if (
            update.docChanged ||
            update.transactions.some((tr) => tr.reconfigured) ||
            !target ||
            !this.target ||
            !sameTarget(this.target, target)
          )
            this.render();
          else if (update.geometryChanged || update.viewportChanged)
            this.position();
        }

        private listen(
          target: EventTarget,
          type: string,
          listener: EventListener,
        ): void {
          target.addEventListener(type, listener);
          this.cleanup.push(() => target.removeEventListener(type, listener));
        }

        private dispose(): void {
          this.session = null;
          this.cleanup.splice(0).forEach((cleanup) => cleanup());
          this.overlay?.remove();
          this.overlay = null;
          this.target = null;
        }

        private render(): void {
          this.dispose();
          if (this.destroyed) return;
          const position =
            this.view.state.facet(codeBlockOptions).languagePosition;
          const target = selectedCode(this.view);
          if (
            position === "off" ||
            !target ||
            (position === "bottom-right" && !this.view.hasFocus)
          )
            return;
          this.target = target;
          const document = this.view.dom.ownerDocument!;
          const overlay = document.createElement("div");
          overlay.className = "paraflow-code-language";
          overlay.dataset.position = position;
          overlay.style.position = "absolute";
          overlay.style.right = "4px";
          overlay.style.top = "0";
          overlay.style.visibility = "hidden";
          const input = document.createElement("input");
          input.type = "text";
          input.className = "paraflow-code-language-input";
          input.setAttribute("aria-label", "Code language");
          input.setAttribute("role", "combobox");
          input.setAttribute("aria-autocomplete", "list");
          input.setAttribute("aria-expanded", "false");
          input.autocomplete = "off";
          input.spellcheck = false;
          input.placeholder = "Code language";
          const code = target.model.blocks[target.block];
          const current = code.language
            ? target.model.source.sliceString(
                code.language.from,
                code.language.to,
              )
            : "";
          input.value = current;
          const sourceOnly = !planCodeLanguage(
            target.model,
            target.block,
            current,
          );
          input.disabled = this.view.state.readOnly || sourceOnly;
          input.title = sourceOnly
            ? "Edit this language in Source view."
            : "Change code language";
          this.listen(input, "focus", () => this.open(input));
          overlay.append(input);
          this.view.dom.append(overlay);
          this.overlay = overlay;
          this.listen(this.view.scrollDOM, "scroll", () => this.position());
          this.listen(document.defaultView!, "resize", () => this.position());
          this.position();
        }

        private position(): void {
          const overlay = this.overlay;
          const target = this.target;
          if (!overlay || !target) return;
          this.view.requestMeasure({
            key: this,
            read: () => {
              if (this.overlay !== overlay) return null;
              const block = target.model.blocks[target.block];
              const atTop = overlay.dataset.position === "top-right";
              const edge = this.view.contentDOM.querySelector<HTMLElement>(
                `.paraflow-code-${atTop ? "first" : "last"}[data-code-block="${block.syntax.from}"]`,
              );
              if (!edge) return null;
              const row = edge.getBoundingClientRect();
              const scrollbar = !atTop
                ? this.view.contentDOM.querySelector<HTMLElement>(
                    `.paraflow-code-scroll-shell[data-code-block="${block.syntax.from}"]`,
                  )
                : null;
              const preview = !atTop
                ? this.view.contentDOM.querySelector<HTMLElement>(
                    `.paraflow-mermaid-companion[data-code-block="${block.syntax.from}"] > .paraflow-mermaid-output`,
                  )
                : null;
              const parent = this.view.dom.getBoundingClientRect();
              const clip = this.view.scrollDOM.getBoundingClientRect();
              const viewportHeight =
                overlay.ownerDocument!.documentElement!.clientHeight;
              const viewportTop = Math.max(0, clip.top);
              const viewportBottom = Math.min(viewportHeight, clip.bottom);
              const height = overlay.getBoundingClientRect().height;
              const bottom =
                preview?.getBoundingClientRect().bottom ??
                scrollbar?.getBoundingClientRect().bottom ??
                row.bottom;
              const outside = atTop
                ? row.top - height - 2
                : preview
                  ? bottom - height - 4
                  : bottom + 3;
              const top = preview
                ? outside
                : Math.max(
                    viewportTop,
                    Math.min(outside, viewportBottom - height),
                  );
              const below = Math.max(0, viewportBottom - top - height - 4);
              const above = Math.max(0, top - viewportTop - 4);
              const list = overlay.querySelector<HTMLElement>("[role=listbox]");
              const flip = (list?.scrollHeight ?? 0) > below && above > below;
              const frameInset = Number.parseFloat(
                overlay.ownerDocument!.defaultView!.getComputedStyle(
                  edge,
                  "::after",
                )!.left,
              );
              const left = Math.max(row.left + (frameInset || 0), clip.left);
              const inset = parseFloat(overlay.ownerDocument!.defaultView!.getComputedStyle(edge).borderRightWidth);
              const right = Math.min(row.right - inset, clip.right);
              const maxWidth = Math.max(0, right - left - 8);
              return {
                top: top - parent.top,
                right: parent.right - right + 4,
                maxWidth,
                visible:
                  maxWidth > 0 &&
                  bottom >= viewportTop &&
                  row.top < viewportBottom &&
                  top >= viewportTop &&
                  top + height <= viewportBottom,
                flip,
                listRoom: flip ? above : below,
              };
            },
            write: (measured) => {
              if (this.overlay !== overlay) return;
              overlay.style.visibility = measured?.visible
                ? "visible"
                : "hidden";
              if (measured) {
                overlay.style.top = `${measured.top}px`;
                overlay.style.right = `${measured.right}px`;
                overlay.style.maxWidth = `${measured.maxWidth}px`;
                overlay.toggleAttribute("data-list-above", measured.flip);
                overlay.style.setProperty(
                  "--paraflow-code-language-room",
                  `${measured.listRoom}px`,
                );
              }
            },
          });
        }

        private open(input: HTMLInputElement): void {
          if (
            this.session ||
            !this.target ||
            !this.overlay ||
            this.view.state.readOnly
          )
            return;
          const target = selectedCode(this.view);
          if (!target || !sameTarget(this.target, target)) return;
          input.dataset.editing = "";
          this.session = {
            ...target,
            selection: this.view.state.selection,
            input,
          };
          const document = input.ownerDocument!;
          const list = document.createElement("div");
          list.className = "paraflow-code-language-suggestions";
          list.id = `paraflow-code-languages-${++languageListId}`;
          list.setAttribute("role", "listbox");
          list.setAttribute("aria-label", "Suggested code languages");
          input.setAttribute("aria-controls", list.id);
          let options: HTMLButtonElement[] = [];
          let selected = -1;
          const choose = (language: string) => {
            input.value = language;
            this.commit(true);
          };
          const recommend = () => {
            const matches = codeLanguageSuggestions(input.value);
            selected = -1;
            input.removeAttribute("aria-activedescendant");
            options = matches.map((language, index) => {
              const option = document.createElement("button");
              option.type = "button";
              option.tabIndex = -1;
              option.id = `${list.id}-${index}`;
              option.setAttribute("role", "option");
              option.setAttribute("aria-selected", "false");
              option.append(
                codeLanguageIcon(document, language),
                document.createTextNode(language),
              );
              return option;
            });
            list.replaceChildren(...options);
            list.hidden = !options.length;
            input.setAttribute("aria-expanded", String(!list.hidden));
            this.position();
          };
          this.listen(list, "mousedown", (event) => event.preventDefault());
          this.listen(list, "click", (event) => {
            const option = (event.target as Element).closest(
              "button[role=option]",
            );
            if (option) choose(option.textContent!);
          });
          this.listen(input, "input", recommend);
          this.listen(input, "keydown", (event) => {
            const key = event as KeyboardEvent;
            event.stopPropagation();
            if (key.isComposing) return;
            if (key.key === "Escape") {
              event.preventDefault();
              this.render();
              this.view.focus();
            } else if (key.key === "Enter") {
              event.preventDefault();
              if (selected >= 0) choose(options[selected].textContent!);
              else this.commit(true);
            } else if (
              options.length &&
              (key.key === "ArrowDown" || key.key === "ArrowUp")
            ) {
              event.preventDefault();
              const step = key.key === "ArrowDown" ? 1 : -1;
              selected =
                selected < 0
                  ? step > 0
                    ? 0
                    : options.length - 1
                  : (selected + step + options.length) % options.length;
              options.forEach((option, index) =>
                option.setAttribute(
                  "aria-selected",
                  String(index === selected),
                ),
              );
              const option = options[selected];
              input.setAttribute("aria-activedescendant", option.id);
              if (option.offsetTop < list.scrollTop)
                list.scrollTop = option.offsetTop;
              else if (
                option.offsetTop + option.offsetHeight >
                list.scrollTop + list.clientHeight
              )
                list.scrollTop =
                  option.offsetTop + option.offsetHeight - list.clientHeight;
            }
          });
          this.listen(input, "blur", () => this.commit(false));
          this.overlay.append(list);
          recommend();
          input.select();
        }

        private commit(focus: boolean): void {
          const session = this.session;
          if (!session) return;
          const current = selectedCode(this.view);
          if (
            this.destroyed ||
            this.view.state.readOnly ||
            this.view.state.doc !== session.model.source ||
            !current ||
            !sameTarget(session, current)
          ) {
            this.render();
            return;
          }
          const plan = planCodeLanguage(
            session.model,
            session.block,
            session.input.value,
          );
          let error: Error | null = null;
          if (!plan) {
            this.render();
            error = new Error(
              "Language not changed. Use a single valid token, or edit the fence in Source view.",
            );
          } else if (plan.changes.length) {
            const selection = session.selection.map(
              this.view.state.changes(plan.changes),
            );
            this.dispose();
            this.view.dispatch({
              changes: plan.changes.map((change) => ({
                ...change,
                insert: Text.of(change.insert.split("\n")),
              })),
              selection,
              effects:
                session.model.blocks[session.block].kind === "indented"
                  ? setHistorySelection.of(selection)
                  : [],
              annotations: [
                Transaction.userEvent.of("input.code.language"),
                isolateHistory.of("full"),
              ],
            });
          } else this.render();
          if (focus) this.view.focus();
          if (error) {
            const status = this.view.dom.ownerDocument!.createElement("span");
            status.setAttribute("role", "alert");
            status.textContent = error.message;
            this.overlay?.append(status);
            onError(error);
          }
        }

        destroy(): void {
          this.destroyed = true;
          this.view.contentDOM.removeEventListener("focus", this.focus);
          this.view.contentDOM.removeEventListener("blur", this.blur);
          this.dispose();
        }
      },
    ),
    EditorView.baseTheme({
      ".paraflow-code-language": {
        zIndex: "5",
        width: "10.625em",
        maxWidth: "95%",
        fontFamily: "var(--paraflow-font-family, system-ui, sans-serif)",
        color: CODE_BLOCK_STYLE.muted,
      },
      ".paraflow-code-language button, .paraflow-code-language input": {
        font: "inherit",
        color: "inherit",
        backgroundColor: CODE_BLOCK_STYLE.background,
        boxShadow: "none",
        padding: "0 .35em",
        minHeight: "0",
        maxWidth: "100%",
      },
      ".paraflow-code-language button": {
        cursor: "pointer",
        border: "1px solid transparent",
      },
      ".paraflow-code-language input": {
        display: "block",
        boxSizing: "border-box",
        width: "100%",
        margin: "0",
        height: "2.1667em",
        padding: ".1667em .5em",
        fontSize: ".75em",
        lineHeight: "1.6667",
        textAlign: "center",
      },
      ".paraflow-code-language-suggestions": {
        position: "absolute",
        insetInlineEnd: "0",
        insetBlockStart: "calc(100% + 2px)",
        width: "100%",
        maxHeight: "min(14em, var(--paraflow-code-language-room, 14em))",
        boxSizing: "border-box",
        overflowY: "auto",
        border: `1px solid ${CODE_BLOCK_STYLE.border}`,
        borderRadius: CODE_BLOCK_STYLE.radius,
        backgroundColor: "var(--paraflow-background, Canvas)",
        boxShadow: "0 2px 6px #0002",
      },
      ".paraflow-code-language[data-list-above] .paraflow-code-language-suggestions":
        {
          insetBlockStart: "auto",
          insetBlockEnd: "calc(100% + 2px)",
        },
      ".paraflow-code-language-suggestions [role=option]": {
        display: "flex",
        alignItems: "center",
        gap: ".65em",
        width: "100%",
        border: "0",
        padding: ".3em .6em",
        fontSize: ".85em",
        background: "transparent",
        textAlign: "start",
      },
      ".paraflow-code-language-icon": {
        flex: "0 0 1em",
        width: "1em",
        height: "1em",
        fill: "none",
        stroke: "currentColor",
        strokeWidth: "1.3",
        strokeLinecap: "round",
        strokeLinejoin: "round",
        color: "var(--paraflow-code-token-function, LinkText)",
      },
      '.paraflow-code-language-icon:is([data-category="terminal"], [data-category="script"])':
        { color: "var(--paraflow-code-token-string, inherit)" },
      '.paraflow-code-language-icon:is([data-category="data"], [data-category="diagram"])':
        { color: "var(--paraflow-code-token-keyword, inherit)" },
      '.paraflow-code-language-icon[data-category="text"]': {
        color: "inherit",
      },
      '.paraflow-code-language-suggestions [role=option]:hover, .paraflow-code-language-suggestions [aria-selected="true"]':
        {
          border: "0",
          background:
            "color-mix(in srgb, var(--paraflow-source-link, LinkText) 14%, transparent)",
        },
      ".paraflow-code-language button:hover, .paraflow-code-language input":
        {
          border: `1px solid ${CODE_BLOCK_STYLE.border}`,
          borderRadius: CODE_BLOCK_STYLE.radius,
        },
      ".paraflow-code-language [role=alert]": { maxWidth: "24em" },
    }),
  ];
}
