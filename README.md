# ParaFlow for VS Code

English | [中文](README.zh.md)

ParaFlow is a Markdown editor for VS Code desktop. Write, read and edit source in one tab. Work directly with lists, tables and offline math previews while VS Code manages saving, Auto Save and undo history.

## Main features

### Paragraphs · [Watch demo](docs/features/assets/videos/paragraph/paragraph.mp4)

<video src="docs/features/assets/videos/paragraph/paragraph.mp4" controls=""></video>

Render single blank lines between paragraphs as clean paragraph spacing (the feature that gave ParaFlow its name), while preserving consecutive blank lines as editable empty paragraphs.

### Lists · [Watch demo](docs/features/assets/videos/list/edit-list.mp4)

<video src="docs/features/assets/videos/list/edit-list.mp4" controls=""></video>

Create, indent, outdent, and exit unordered, ordered, and task lists naturally with `Enter`, `Tab`, and `Shift+Tab`.

### Tables · [Watch demo](docs/features/assets/videos/table/edit-table.mp4)

<video src="docs/features/assets/videos/table/edit-table.mp4" controls=""></video>

Edit auto-sized tables with a floating alignment and row/column toolbar, plus full HTML table support including multi-cell drag selection, cell merging, and splitting.

### Quotes and Callouts · [Watch demo](docs/features/assets/videos/quotes-and-callouts/create-quote.mp4)

<video src="docs/features/assets/videos/quotes-and-callouts/create-quote.mp4" controls=""></video>

Let ParaFlow manage `>` prefixes, paragraphs, and nested lists inside quotes, collapsible Callouts, and HTML `<details>` blocks.

### Math · [Watch demo](docs/features/assets/videos/math/edit-math.mp4)

<video src="docs/features/assets/videos/math/edit-math.mp4" controls=""></video>

Preview inline and display math offline with KaTeX. [Define reusable macros, number equations, and refer to them by label](docs/features/EN/math.en.md).

### Code blocks · [Watch demo](docs/features/assets/videos/codeblock/create.mp4)

<video src="docs/features/assets/videos/codeblock/create.mp4" controls=""></video>

Hide triple-backtick fences automatically while displaying line numbers, word wrap, and a corner language selector.

### Reading and Source views · [Watch demo](docs/features/assets/videos/views/change-view.mp4)

<video src="docs/features/assets/videos/views/change-view.mp4" controls=""></video>

Use `Ctrl+E` for ReadingView and `Ctrl+/` for SourceMode. Click the status bar to switch views or compare selection and document counts.

### More features

- Stable heading editing, subtle gray inline formatting markers while editing, centered images with click-to-reveal syntax, and comment visibility controls.
- [Bundled content themes and typography overrides](docs/features/EN/themes.en.md): follow VS Code's active palette or pick GitHub, Newsprint, Night, Pixyll, or Whitey offline, with custom font, content width, and line height options.
- Click links to edit their Markdown source, or `Ctrl+Click` (`Cmd+Click` on macOS) to open external URLs, relative files, and in-page headings.
- Full-source `Ctrl+F` search across offscreen sections in long documents, folded Callouts (auto-expanded on match), and table cells (temporarily revealing matched table source).
- Use VS Code history, view source side by side, compare conflicting edits, and recover unfinished input. Press `Ctrl+Shift+O` to save and open a local file in its default app. A local extension host can export remote or virtual documents as separate copies.
- Search Settings for `@ext:flovst.paraflow` to browse 44 options in six groups. See the [documentation index](docs/README.md) and try the [Markdown syntax showcase](docs/features/examples/showcase.en.md).

## Installation

### Install from VSIX

1. Open the Command Palette (`Ctrl+Shift+P`) in desktop VS Code, run **Extensions: Install from VSIX…**, and select `paraflow-0.0.4.vsix`.
2. Open an `.md` or `.markdown` file. Run **View: Reopen Editor With…** and select **ParaFlow**. To make it the default, choose **Configure default editor** for that file type.
3. Use the status bar mode picker, or press `Ctrl+/` to toggle SourceMode and `Ctrl+E` to toggle ReadingView.

<details>
<summary>Build from source</summary>

Build with Node.js 22.13 or later and pnpm 11.25.0. This version was tested with Node.js 24. Run these commands from the source directory.

```sh
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm run build
pnpm test
pnpm run package:vsix
```

The packaged `.vsix` is written to `dist/`.

</details>

## Compatibility and licensing

- Version `0.0.4` targets VS Code desktop `^1.100.0`. Testing focuses on Windows. Coverage of macOS, Linux, SSH, WSL and Dev Containers is incomplete.
- VS Code may disable the installed extension in Restricted Mode. Workspace math macros only load in trusted workspaces.
- Mermaid diagram rendering (currently kept as fenced code source), workspace-wide `[[Wiki link]]` indexing, and custom theme ZIP import/export are not yet included.
- ParaFlow is licensed under [AGPL-3.0-or-later](LICENSE). See the [third-party notices](THIRD-PARTY-NOTICES.md) and [theme and font notices](themes/typora/NOTICE.txt) for credits and applicable terms.

## Development and feedback

When reporting an issue, please include your VS Code version, reproduction steps, expected vs. actual behavior, and a minimal Markdown sample.

```sh
pnpm run typecheck     # TypeScript type checking
pnpm run build         # Bundle extension host, webview, and editor core
pnpm test              # Run unit tests and DOM behavior suites
pnpm run test:host     # Run isolated VS Code host integration tests
pnpm run package:vsix  # Build the VSIX
pnpm run test:package  # Install the VSIX and run isolated host tests
```
