# ParaFlow for VS Code

English | [中文](README.zh.md)

ParaFlow is a VS Code extension that brings Typora-style distraction-free typography and structured Markdown editing into VS Code—covering paragraph spacing, nested lists, Markdown and HTML tables, math preview, and same-tab view switching—while VS Code natively manages your files, undo history, and Auto Save.

## Main features

##### Paragraphs

<video src="docs/features/assets/videos/paragraph/paragraph.mp4" controls=""></video>

Render single blank lines between paragraphs as clean paragraph spacing (the feature that gave ParaFlow its name), while preserving consecutive blank lines as editable empty paragraphs.

##### Lists

<video src="docs/features/assets/videos/list/edit-list.mp4" controls=""></video>

Create, indent, outdent, and exit unordered, ordered, and task lists naturally with `Enter`, `Tab`, and `Shift+Tab`.

##### Tables

<video src="docs/features/assets/videos/table/edit-table.mp4" controls=""></video>

Edit auto-sized tables with a floating alignment and row/column toolbar, plus full HTML table support including multi-cell drag selection, cell merging, and splitting.

##### Quotes and Callouts

<video src="docs/features/assets/videos/quotes-and-callouts/create-quote.mp4" controls=""></video>

Let ParaFlow manage `>` prefixes, paragraphs, and nested lists inside quotes, collapsible Callouts, and HTML `<details>` blocks.

##### Math

<video src="docs/features/assets/videos/math/edit-math.mp4" controls=""></video>

Preview inline formulas live and edit display math blocks without exposing `$$` delimiters during everyday reading, backed by bundled offline KaTeX fonts.

##### Code blocks

<video src="docs/features/assets/videos/codeblock/create.mp4" controls=""></video>

Hide triple-backtick fences automatically while displaying line numbers, word wrap, and a corner language selector.

##### Reading and Source views

<video src="docs/features/assets/videos/views/change-view.mp4" controls=""></video>

Switch views in milliseconds inside the same tab with `Ctrl+E` (ReadingView) and `Ctrl+/` (SourceMode), paired with compact mode and statistics menus in the status bar.

Other features:

- Stable heading editing, subtle gray inline formatting markers while editing, centered images with click-to-reveal syntax, and comment visibility controls.
- [Bundled content themes and typography overrides](docs/features/EN/themes.en.md): follow VS Code's active palette or pick GitHub, Newsprint, Night, Pixyll, or Whitey offline, with custom font, content width, and line height options.
- Click links to edit their Markdown source, or `Ctrl+Click` (`Cmd+Click` on macOS) to open external URLs, relative files, and in-page headings.
- Full-source `Ctrl+F` search across offscreen sections in long documents, folded Callouts (auto-expanded on match), and table cells (temporarily revealing matched table source).
- Native `TextDocument` integration: shares VS Code Save, Auto Save, and `Ctrl+Z` Undo/Redo; open native VS Code Source side by side, compare concurrent conflicts in VS Code's native Diff view, recover unfinished IME input, or press `Ctrl+Shift+O` to save and open in your system default app.
- Fine-tune 40 options in Settings under `@ext:flovst.paraflow`. Browse the [documentation index](docs/README.md) and try the [Markdown syntax showcase](docs/features/examples/showcase.en.md).

## Installation

#### Install from VSIX

1. Open the Command Palette (`Ctrl+Shift+P`) in desktop VS Code, run **Extensions: Install from VSIX…**, and select `paraflow-0.0.3.vsix`.
2. Open any `.md` or `.markdown` file. Click the editor-type dropdown on the right side of the breadcrumb bar (or run **View: Reopen Editor With…**) and select **ParaFlow**; choose **Set Default for '\*.md'** to make it your default Markdown editor.
3. Use the status bar mode picker, or press `Ctrl+/` to toggle SourceMode and `Ctrl+E` to toggle ReadingView.

<details>
<summary>Build from source</summary>

Requires Node.js 20+ (Node.js 24 recommended) and pnpm 11.25.0. Run in the source directory:

```sh
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm run build
pnpm test
pnpm run package:vsix
```

The packaged `.vsix` is written to `dist/`.

</details>

## Misc

#### Known limitations and notes

- This private preview (`0.0.3`) is developed and tested primarily on Windows desktop VS Code (`^1.100.0`). macOS, Linux, and remote environments (SSH, WSL, Dev Containers) have not yet been fully verified.
- VS Code Restricted Mode prevents custom editors from activating; trust the workspace folder to use ParaFlow.
- Mermaid diagram rendering (currently kept as fenced code source), workspace-wide `[[Wiki link]]` indexing, and custom theme ZIP import/export are not yet included.
- Licensed under [AGPL-3.0-or-later](LICENSE); see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) for third-party credits. Redistribution permissions for the bundled Typora theme assets remain under review—this package is for private testing.

## Development and feedback

When reporting an issue, please include your VS Code version, reproduction steps, expected vs. actual behavior, and a minimal Markdown sample.

```sh
pnpm run typecheck     # TypeScript type checking
pnpm run build         # Bundle extension host, webview, and editor core
pnpm test              # Run unit tests and DOM behavior suites
pnpm run test:host     # Run isolated VS Code host integration tests
pnpm run test:package  # Package VSIX and run unpacked host verification
```
