# Code blocks

[Documentation](../../README.md) · [中文](../zh-CN/code-blocks.zh.md)

ParaFlow enhances fenced code blocks with:

- Automatic hiding of opening and closing ` ``` ` fence lines during LivePreview editing
- Per-block line numbers
- Configurable word wrap or horizontal scrolling for long lines
- A corner language badge and picker (bottom-right or top-right)
- Syntax highlighting, clean selection/copying, and optional fence auto-closing on smart paste

## Use

<video src="../assets/videos/codeblock/create.mp4" controls=""></video>

Type ` ``` ` followed by a language identifier (such as ` ```typescript `) and press `Enter` on an empty line in LivePreview to create a fenced code block. Once created, the triple-backtick fences stay hidden so you can edit code without breaking the block boundaries; use the language label in the corner to inspect or change the language, or press `Ctrl + /` to edit raw fences directly in SourceMode.

**Word wrap**

![Code block word wrap and language badge](../assets/images/codeblock-wrap.png)

When word wrap is enabled (on by default), long code lines wrap cleanly inside the code block container just like VS Code's editor Word Wrap; turning it off displays a horizontal scrollbar instead.

> Note: Mermaid diagram rendering is not yet bundled in this version—`mermaid` blocks remain displayed and editable as standard fenced code blocks across all views.

## Settings

Search Settings for `@ext:flovst.paraflow` under **Tables and Content**:

| Setting | Purpose |
| --- | --- |
| `paraflow.codeBlocks.lineNumbers` | Show line numbers inside fenced code blocks (on by default) |
| `paraflow.codeBlocks.wordWrap` | Wrap long lines inside fenced code blocks (on by default) |
| `paraflow.codeBlocks.languageLabel` | Corner position of the language badge: `bottom-right` (default), `top-right`, or `off` |
| `paraflow.paste.closeCodeFences` | Automatically close unfinished code fences during smart paste (off by default) |

Code block backgrounds, borders, and monospace fonts adapt to the active [content theme](themes.en.md). For paste modes, see [Views, search, and VS Code integration](views-and-integration.en.md).

## Examples

Open the "Code blocks" section of the [Markdown syntax showcase](../examples/showcase.en.md) to check line numbers, syntax highlighting, language badge placement, and long-line wrapping.
