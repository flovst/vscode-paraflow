import type { CodeBlockOptions } from "../editor/features/codeBlock/state";
import { paintMermaid, isMermaidLanguage, type MermaidPreviewRenderer } from "../editor/mermaidPreview";
import {
  CODE_TOKEN_COLORS,
  CODE_TOKEN_CSS,
  highlightCode,
} from "../editor/codeHighlight";
import { CODE_PALETTE_CSS } from "../editor/codePalette";
import {
  BLOCK_CODE_FONT_FAMILY,
  CODE_BLOCK_STYLE,
} from "../editor/features/codeBlock/styles";

const classOwners = new WeakMap<
  HTMLElement,
  { readonly classes: readonly string[] }
>();

export const CODE_BLOCK_DISPLAY_CSS = `
pre.paraflow-reading-code {
  position: relative;
  max-width: 100%;
  margin-block: var(--paraflow-code-block-gap, var(--paraflow-paragraph-gap, .5em));
  padding-block: ${CODE_BLOCK_STYLE.paddingStart} ${CODE_BLOCK_STYLE.paddingEnd};
  overflow: hidden;
  white-space: normal;
  background: ${CODE_BLOCK_STYLE.background};
  border: ${CODE_BLOCK_STYLE.frameInset} solid ${CODE_BLOCK_STYLE.border};
  border-radius: ${CODE_BLOCK_STYLE.radius};
  font-family: ${BLOCK_CODE_FONT_FAMILY};
  font-size: ${CODE_BLOCK_STYLE.fontSize};
  line-height: ${CODE_BLOCK_STYLE.lineHeight};
}
.paraflow-reading-code-scroll { max-width: 100%; overflow-x: auto; }
pre.paraflow-reading-code code {
  display: block;
  width: max-content;
  min-width: 100%;
  padding: 0;
  white-space: normal;
  background: transparent;
  font: inherit;
  color: ${CODE_TOKEN_COLORS["paraflow-code-token-plain"]};
}
.paraflow-reading-code-row {
  display: flex;
  min-height: 1lh;
}
.paraflow-reading-code-text { padding: 0 ${CODE_BLOCK_STYLE.textEnd} 0 ${CODE_BLOCK_STYLE.textInset}; white-space: pre; }
.paraflow-reading-code-numbered .paraflow-reading-code-row::before {
  content: attr(data-md-code-line);
  position: sticky;
  left: 0;
  flex: 0 0 var(--md-code-number-width);
  padding: 0 ${CODE_BLOCK_STYLE.gutterEnd} 0 ${CODE_BLOCK_STYLE.gutterStart};
  border-right: 1px solid ${CODE_BLOCK_STYLE.border};
  color: ${CODE_BLOCK_STYLE.muted};
  background:
    linear-gradient(${CODE_BLOCK_STYLE.background}, ${CODE_BLOCK_STYLE.background}),
    var(--paraflow-background, Canvas);
  text-align: right;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  user-select: none;
}
.paraflow-reading-code-wrap .paraflow-reading-code-scroll { overflow-x: hidden; }
pre.paraflow-reading-code-wrap code { width: 100%; }
.paraflow-reading-code-wrap .paraflow-reading-code-text {
  min-width: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.paraflow-reading-code-copy, .paraflow-reading-code-language {
  position: absolute;
  right: .5em;
  z-index: 1;
  font: ${CODE_BLOCK_STYLE.captionFont};
  color: ${CODE_BLOCK_STYLE.muted};
}
.paraflow-reading-code-copy {
  top: .25em;
  padding: .1em .35em;
  background: ${CODE_BLOCK_STYLE.background};
  border: 1px solid ${CODE_BLOCK_STYLE.border};
  border-radius: ${CODE_BLOCK_STYLE.radius};
  opacity: 0;
}
.paraflow-reading-code:hover .paraflow-reading-code-copy,
.paraflow-reading-code:focus-within .paraflow-reading-code-copy,
.paraflow-reading-code-copy[data-md-code-copy-status] {
  opacity: 1;
}
.paraflow-reading-code-language { bottom: .25em; }
.paraflow-reading-code-language[data-position="top-right"] { top: .25em; bottom: auto; }
.paraflow-reading-code-language {
  opacity: 0;
  padding-inline: .25em;
  background: ${CODE_BLOCK_STYLE.background};
  pointer-events: none;
}
.paraflow-reading-code:hover .paraflow-reading-code-language,
.paraflow-reading-code:focus-within .paraflow-reading-code-language { opacity: 1; }
.paraflow-reading-code:hover .paraflow-reading-code-language[data-position="top-right"],
.paraflow-reading-code:focus-within .paraflow-reading-code-language[data-position="top-right"],
.paraflow-reading-code:has([data-md-code-copy-status]) .paraflow-reading-code-language[data-position="top-right"] {
  right: 6.5em;
}
${CODE_TOKEN_CSS}
${CODE_PALETTE_CSS}
`;

export function createCodeBlockDisplay(
  root: HTMLElement,
  options: CodeBlockOptions,
  copyText: (text: string) => Promise<void>,
  onError: (error: unknown) => void,
  renderMermaid?: MermaidPreviewRenderer,
): () => void {
  const cleanups: (() => void)[] = [];
  for (const pre of root.querySelectorAll(
    "pre[data-md-code-block]",
  ) as NodeListOf<HTMLElement>) {
    const code = pre.querySelector(":scope > code") as HTMLElement | null;
    if (!code) continue;
    const document = pre.ownerDocument!;
    const payload = code.textContent ?? "";
    const language = pre.dataset.mdCodeLanguage ?? "";
    const original = Array.from(code.childNodes) as Node[];
    const tokens = highlightCode(payload, language);
    const rows = payload.split("\n");
    const rendered: Node[] = [];
    let offset = 0;
    let tokenIndex = 0;
    for (const [index, text] of rows.entries()) {
      // Keep exact textContent; CSS hides only these separators between row boxes.
      if (index > 0) rendered.push(document.createTextNode("\n"));
      const row = document.createElement("span");
      row.className = "paraflow-reading-code-row";
      row.dataset.mdCodeLine = String(index + 1);
      const body = document.createElement("span");
      body.className = "paraflow-reading-code-text";
      const end = offset + text.length;
      let cursor = offset;
      while (tokenIndex < tokens.length && tokens[tokenIndex].to <= offset)
        tokenIndex++;
      for (let i = tokenIndex; i < tokens.length && tokens[i].from < end; i++) {
        const token = tokens[i];
        const from = Math.max(offset, token.from);
        const to = Math.min(end, token.to);
        body.append(document.createTextNode(payload.slice(cursor, from)));
        const span = document.createElement("span");
        span.className = token.classes;
        span.textContent = payload.slice(from, to);
        body.append(span);
        cursor = to;
      }
      body.append(document.createTextNode(payload.slice(cursor, end)));
      row.append(body);
      rendered.push(row);
      offset = end + 1;
    }
    code.replaceChildren(...rendered);
    const scroller = document.createElement("div");
    scroller.className = "paraflow-reading-code-scroll";
    scroller.style.setProperty(
      "--md-code-number-width",
      `${String(rows.length).length}ch`,
    );
    pre.insertBefore(scroller, code);
    scroller.append(code);
    if (renderMermaid && isMermaidLanguage(language)) {
      const output = document.createElement("span");
      output.className = "paraflow-mermaid-preview";
      pre.append(output);
      const stop = paintMermaid(output, renderMermaid, payload, image => {
        pre.classList.toggle("paraflow-rendered-diagram", !!image);
        if (image) output.replaceChildren(image);
        else output.replaceChildren();
      });
      cleanups.push(() => {
        stop();
        output.remove();
        pre.classList.remove("paraflow-rendered-diagram");
      });
    }
    const classes = ["paraflow-reading-code"];
    if (options.wordWrap) classes.push("paraflow-reading-code-wrap");
    if (options.lineNumbers) classes.push("paraflow-reading-code-numbered");
    if (options.syntaxPalette && options.syntaxPalette !== "theme")
      classes.push(`paraflow-code-palette-${options.syntaxPalette}`);
    const addedClasses = classes.filter(
      (name) => !pre.classList.contains(name),
    );
    const previousOwner = classOwners.get(pre);
    for (const name of previousOwner?.classes ?? [])
      if (!classes.includes(name)) pre.classList.remove(name);
    const owner = {
      classes: [
        ...new Set([...(previousOwner?.classes ?? []), ...addedClasses]),
      ],
    };
    classOwners.set(pre, owner);
    pre.classList.add(...addedClasses);
    const label =
      language && options.languagePosition !== "off"
        ? document.createElement("span")
        : null;
    if (label) {
      label.className = "paraflow-reading-code-language";
      label.dataset.position = options.languagePosition;
      label.textContent =
        language.toLowerCase() === "mermaid" ? "Mermaid" : language;
      pre.append(label);
    }
    const button = document.createElement("button");
    button.className = "paraflow-reading-code-copy";
    button.dataset.mdCodeCopy = "";
    button.type = "button";
    button.textContent = "Copy";
    button.setAttribute("aria-live", "polite");
    pre.append(button);
    let active = true;
    let pending = false;
    const ownsCode = () =>
      code.childNodes.length === rendered.length &&
      rendered.every((node, index) => code.childNodes[index] === node) &&
      code.textContent === payload;
    const current = () =>
      active &&
      root.contains(pre) &&
      scroller.parentNode === pre &&
      code.parentNode === scroller &&
      button.parentNode === pre &&
      ownsCode();
    const status = (value: string, text: string) => {
      button.dataset.mdCodeCopyStatus = value;
      button.textContent = text;
    };
    const copy = async () => {
      if (pending || !current()) return;
      pending = true;
      button.disabled = true;
      status("pending", "Copying…");
      try {
        await copyText(payload);
        if (current()) status("success", "Copied");
      } catch (error) {
        if (current()) {
          status("error", "Copy failed");
          onError(error);
        }
      } finally {
        pending = false;
        if (current()) button.disabled = false;
      }
    };
    button.addEventListener("click", copy);
    cleanups.push(() => {
      active = false;
      button.removeEventListener("click", copy);
      button.remove();
      label?.remove();
      if (ownsCode()) code.replaceChildren(...original);
      if (scroller.parentNode === pre) {
        // Preserve any newer content placed inside the owned scroll wrapper.
        scroller.replaceWith(...Array.from(scroller.childNodes));
      }
      if (classOwners.get(pre) === owner) {
        pre.classList.remove(...owner.classes);
        classOwners.delete(pre);
      }
    });
  }
  return () => {
    for (const cleanup of cleanups.splice(0)) cleanup();
  };
}
