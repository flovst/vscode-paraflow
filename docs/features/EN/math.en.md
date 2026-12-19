# Math

[Documentation](../../README.md) · [中文](../zh-CN/math.zh.md)

ParaFlow provides live preview for inline formulas and Typora-style display math block editing, bundled with offline KaTeX stylesheets and fonts so equations render without network access.

## Use

<video src="../assets/videos/math/edit-math.mp4" controls=""></video>

Editing equations in LivePreview:

- **Inline math (`$...$`):** rendered directly in the line while reading; clicking or moving the caret into the formula reveals the LaTeX source alongside a live preview, then collapses back to rendered math when the caret leaves.
- **Display math blocks (`$$...$$`):** hides the opening and closing `$$` delimiters while rendered so routine edits cannot accidentally break block boundaries; click inside the block to edit multi-line LaTeX with a live equation preview below, or press `Ctrl + /` to modify delimiters in SourceMode.

In ReadingView (`Ctrl + E`), formulas remain read-only and searchable by their underlying LaTeX source with `Ctrl + F`.

## Settings

Equation colors, sizing, and active source contrast adapt automatically to the selected [content theme](themes.en.md) across both light and dark palettes.

## Examples

Open the "Math" section of the [Markdown syntax showcase](../examples/showcase.en.md) to inspect and edit inline formulas, integrals, and multi-term display equations.
