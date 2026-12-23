# ParaFlow for VS Code

English | [中文](README.zh.md)

ParaFlow is an extension that brings some of Typora's features and editing experience (and maybe more) to VS Code, including paragraph handling, list editing, and math editing.

![ParaFlow in VS Code with the GitHub light theme, a formula, a table and linked notes](docs/features/assets/images/paraflow-en.png)

## Main features

### Paragraphs

<video src="docs/features/assets/videos/paragraph/paragraph.mp4" controls=""></video>

https://github.com/user-attachments/assets/21717220-1f9f-4c7a-a0e4-872a2f486145

A blank line adds space between paragraphs. Extra blank lines stay editable.

### Lists

<video src="docs/features/assets/videos/list/edit-list.mp4" controls=""></video>

https://github.com/user-attachments/assets/25828932-86f3-48bc-a9c2-c63bbea87d48

Use `Enter` to add a list item and `Tab` or `Shift+Tab` to change its level. This works for task lists too.

### Tables

<video src="docs/features/assets/videos/table/edit-table.mp4" controls=""></video>

https://github.com/user-attachments/assets/132445f4-9213-47c7-b281-0b3b83441e6f

Use the toolbar to align cells or insert rows and columns. In HTML tables, drag to select cells, then merge or split them.

### Quotes and Callouts

<video src="docs/features/assets/videos/quotes-and-callouts/create-quote.mp4" controls=""></video>

https://github.com/user-attachments/assets/9cef7668-1123-47f9-b341-5a07f16fc4b2

ParaFlow adds `>` when you start a new line in a quote. Fold and expand Callouts with a click.

### Math

<video src="docs/features/assets/videos/math/edit-math.mp4" controls=""></video>

https://github.com/user-attachments/assets/fd78f7bd-c333-46cd-90de-64f63b0bd5fc

Preview math offline with KaTeX. [Reuse macros, number equations, and reference them by label](docs/features/EN/math.en.md).

### Code blocks

<video src="docs/features/assets/videos/codeblock/create.mp4" controls=""></video>

https://github.com/user-attachments/assets/b255ef02-e3bb-4482-b258-900c5c589764

Show line numbers, wrap long lines, and click the language label to change syntax highlighting.

### Reading and Source views

<video src="docs/features/assets/videos/views/change-view.mp4" controls=""></video>

https://github.com/user-attachments/assets/b48af45b-4ee4-48ae-a4b4-5152c4fcc1cc

Press `Ctrl+E` to toggle reading view or `Ctrl+/` to toggle source view.

### More features

- Follow VS Code’s colors or choose one of [five built-in themes](docs/features/EN/themes.en.md).
- Type `[[` to [find a note](docs/features/EN/inline-and-media.en.md#workspace-wiki-links) or link to a heading. Use `Ctrl+Click` (`Cmd+Click` on macOS) to open a link.
- Preview [Mermaid diagrams](docs/features/EN/code-blocks.en.md#mermaid-diagrams) offline. Click a diagram to edit its source.
- Paste a screenshot or drop files into a local note to [save attachments](docs/features/EN/inline-and-media.en.md#attachments) beside it.
- Right-click to format text and paragraphs or insert links, tables, code and math.
- Search the entire document with `Ctrl+F`, including tables and folded Callouts.
- Click the status bar to see word counts and estimated reading time.

[Feature guide](docs/README.md) · [Markdown examples](docs/features/examples/showcase.en.md)

## Installation

1. In the VS Code Command Palette (`Ctrl+Shift+P`), run **Extensions: Install from VSIX…** and select `paraflow-0.1.4.vsix`.
2. Open a Markdown file, run **View: Reopen Editor With…**, and choose **ParaFlow**. To use it for all files of that type, choose **Configure default editor**.

Search Settings for `@ext:flovst.paraflow` to customize ParaFlow.

<details>
<summary>Build from source</summary>

Use Node.js 22.13 or later and pnpm 11.25.0. Run the following commands in the project directory.

```sh
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm run build
pnpm test
pnpm run package:vsix
```

The VSIX is written to `dist/`.

</details>

## Feedback

[Report an issue](https://github.com/flovst/vscode-paraflow/issues) with your VS Code version, steps to reproduce the problem, and a short Markdown example.
