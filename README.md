# ParaFlow for VS Code

English | [中文](README.zh.md)

ParaFlow brings Typora-style Markdown editing to VS Code. Write, read, and edit the source in a single tab.

## Main features

### Paragraphs · [Watch demo](docs/features/assets/videos/paragraph/paragraph.mp4)

<video src="docs/features/assets/videos/paragraph/paragraph.mp4" controls=""></video>

A blank line adds space between paragraphs. Extra blank lines stay editable.

### Lists · [Watch demo](docs/features/assets/videos/list/edit-list.mp4)

<video src="docs/features/assets/videos/list/edit-list.mp4" controls=""></video>

Use `Enter` to add a list item and `Tab` or `Shift+Tab` to change its level. This works for task lists too.

### Tables · [Watch demo](docs/features/assets/videos/table/edit-table.mp4)

<video src="docs/features/assets/videos/table/edit-table.mp4" controls=""></video>

Use the toolbar to align cells or insert rows and columns. In HTML tables, drag to select cells, then merge or split them.

### Quotes and Callouts · [Watch demo](docs/features/assets/videos/quotes-and-callouts/create-quote.mp4)

<video src="docs/features/assets/videos/quotes-and-callouts/create-quote.mp4" controls=""></video>

ParaFlow adds `>` when you start a new line in a quote. Fold and expand Callouts with a click.

### Math · [Watch demo](docs/features/assets/videos/math/edit-math.mp4)

<video src="docs/features/assets/videos/math/edit-math.mp4" controls=""></video>

Preview math offline with KaTeX. [Reuse macros, number equations, and reference them by label](docs/features/EN/math.en.md).

### Code blocks · [Watch demo](docs/features/assets/videos/codeblock/create.mp4)

<video src="docs/features/assets/videos/codeblock/create.mp4" controls=""></video>

Show line numbers, wrap long lines, and click the language label to change syntax highlighting.

### Reading and Source views · [Watch demo](docs/features/assets/videos/views/change-view.mp4)

<video src="docs/features/assets/videos/views/change-view.mp4" controls=""></video>

Press `Ctrl+E` to toggle reading view or `Ctrl+/` to toggle source view.

### More features

- Follow VS Code’s colors or choose one of [five built-in themes](docs/features/EN/themes.en.md).
- Click a link to edit it. `Ctrl+Click` (`Cmd+Click` on macOS) to open it.
- Search the entire document with `Ctrl+F`, including tables and folded Callouts.
- Click the status bar to see word counts and estimated reading time.

[Feature guide](docs/README.md) · [Markdown examples](docs/features/examples/showcase.en.md)

## Installation

1. In the VS Code Command Palette (`Ctrl+Shift+P`), run **Extensions: Install from VSIX…** and select `paraflow-0.1.0.vsix`.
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
