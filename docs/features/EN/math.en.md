# Math

[Documentation](../../README.md) · [中文](../zh-CN/math.zh.md)

ParaFlow renders math offline with KaTeX by default. Set `paraflow.math.engine` to `mathjax` to use MathJax in both previews. Colors and sizing follow the [content theme](themes.en.md).

## Use

<video src="../assets/videos/math/edit-math.mp4" controls=""></video>

https://github.com/user-attachments/assets/fd78f7bd-c333-46cd-90de-64f63b0bd5fc

In LivePreview, move the caret into `$...$` or click a `$$...$$` block to edit its LaTeX source. Switch to SourceMode with `Ctrl+/` to edit the delimiters. In ReadingView (`Ctrl+E`), use `Ctrl+F` to search the underlying source.

## Settings

In VS Code Settings, search for `@ext:flovst.paraflow` and select **Math**.

| Setting | Default | Effect |
| --- | --- | --- |
| `paraflow.math.engine` | `katex` | Use KaTeX or MathJax (`mathjax`). |
| `paraflow.math.extendedCommands` | `true` | Enables shortcuts such as `\Q` for `\mathbb{Q}`. |
| `paraflow.math.documentMacros` | `true` | Makes macros available to later formulas in the same file and loads workspace macros in trusted folders. |
| `paraflow.math.numbering` | `ams` | `ams` numbers environments such as `equation` and `align`. Choose `all` to include ordinary display blocks or `none` to keep only manual tags. |
| `paraflow.math.references` | `false` | Resolves `\ref` and `\eqref` to a `\label` in the same document, even when the label comes later. |

## Reference a numbered equation

Enable `paraflow.math.references` and leave the other settings at their defaults. Try this in a new Markdown file.

```markdown
Let $\newcommand{\vect}[1]{\mathbf{#1}}\vect{x}\in\Q^n$. See $\eqref{norm}$.

$$
\begin{equation}
\lVert \vect{x} \rVert^2 = \sum_{i=1}^n x_i^2 \label{norm}
\end{equation}
$$
```

The first formula defines `\vect` for later use. Here `\eqref{norm}` shows **(1)** and `\ref{norm}` shows **1**. If you see `???`, check that the label matches a numbered equation. For a manual tag, add `\tag{A}` before `\label{norm}`.

## Share macros across files

With document macros enabled, each trusted workspace folder uses its own `.vscode/paraflow/preamble.sty`. In the Command Palette (`Ctrl+Shift+P`), search for **ParaFlow**.

1. Run **Open Workspace Math Macros (preamble.sty)** to open or create the UTF-8 file. Include only macro definitions, such as `\newcommand{\setof}[1]{\left\{#1\right\}}`.
2. Save the file and run **Reload Workspace Math Macros** after each manual edit. Try `$\setof{a,b}$` in a Markdown file in that folder.
3. To move definitions between folders, use **Export Workspace Math Macros** and **Import Workspace Math Macros**. A successful import applies immediately. Export copies only the saved macro file.

For more examples, see the [Markdown syntax showcase](../examples/showcase.en.md).
