# ParaFlow for VS Code

English | [中文](README.zh.md)

ParaFlow is an extension that brings some of Typora's features and editing experience (and maybe more) to VS Code, including paragraph handling, list editing, and math editing.

![Edit lists, math and tables, fold a callout and switch views in ParaFlow](docs/features/assets/videos/demo.gif)

[Video (MP4)](docs/features/assets/videos/demo.mp4) · [Feature guide](docs/README.md) · [Markdown examples](docs/features/examples/showcase.en.md)

## Getting started

Install [ParaFlow](https://marketplace.visualstudio.com/items?itemName=flovst.paraflow) from the VS Code Marketplace or download the VSIX from [Releases](https://github.com/flovst/vscode-paraflow/releases).

Open a Markdown file, right-click its tab and choose **Reopen Editor With…** → **ParaFlow**. You can also set ParaFlow as the default editor there.

- Press `Enter` to add a [list item](docs/features/EN/lists.en.md). Use `Tab` and `Shift+Tab` to change its level.
- Drag [table](docs/features/EN/tables.en.md) rows and columns to reorder them. Click a [formula](docs/features/EN/math.en.md) or [Mermaid diagram](docs/features/EN/code-blocks.en.md#mermaid-diagrams) to edit its source.
- Type `[[` to [find a note or link to a heading](docs/features/EN/inline-and-media.en.md#workspace-wiki-links).
- Paste, drop or choose files in local and Remote SSH notes. Customize [attachment folders and filenames](docs/features/EN/inline-and-media.en.md#attachments).
- Press `Ctrl+Shift+O` to [edit a Remote SSH note in your default app](docs/features/EN/views-and-integration.en.md#native-file-sync-input-safety-and-external-open). Saving updates the remote note.
- Press `Ctrl+E` to toggle reading view or `Ctrl+/` to toggle source view.

Search Settings for `@ext:flovst.paraflow` to change [paragraph spacing](docs/features/EN/paragraphs.en.md), [callout styles](docs/features/EN/containers.en.md) and [content themes](docs/features/EN/themes.en.md).

![ParaFlow with the GitHub light theme](docs/features/assets/images/paraflow-en.png)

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
