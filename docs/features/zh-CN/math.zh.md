# 公式

[文档索引](../../README.zh.md) · [English](../EN/math.en.md)

ParaFlow 默认使用 KaTeX 离线渲染公式。将 `paraflow.math.engine` 设为 `mathjax`，即可在实时预览和阅读视图中使用 MathJax。颜色和字号跟随[正文主题](themes.zh.md)。

## 使用

<video src="../assets/videos/math/edit-math.mp4" controls=""></video>

https://github.com/user-attachments/assets/fd78f7bd-c333-46cd-90de-64f63b0bd5fc

在实时预览中，将光标移入 `$...$` 或单击 `$$...$$` 公式块即可编辑 LaTeX 源码。按 `Ctrl+/` 切换到源码视图可修改定界符。在阅读视图（`Ctrl+E`）中，按 `Ctrl+F` 可检索公式源码。

## 设置

在 VS Code 设置中搜索 `@ext:flovst.paraflow`，选择**公式**分组。

| 设置 | 默认值 | 作用 |
| --- | --- | --- |
| `paraflow.math.engine` | `katex` | 选择 KaTeX 或 MathJax（`mathjax`）。 |
| `paraflow.math.extendedCommands` | `true` | 启用扩展简写，例如用 `\Q` 表示 `\mathbb{Q}`。 |
| `paraflow.math.documentMacros` | `true` | 允许同一文档的后续公式使用前面定义的宏，也会加载受信任工作区中的宏文件。 |
| `paraflow.math.numbering` | `ams` | `ams` 为 `equation`、`align` 等环境编号。`all` 将普通公式块也纳入编号范围，`none` 只保留手动标签。 |
| `paraflow.math.references` | `false` | 用 `\ref` 和 `\eqref` 引用同一文档中由 `\label` 标记的公式，支持引用后文的公式。 |

## 引用带编号的公式

开启 `paraflow.math.references`，其他设置保留默认值。在新的 Markdown 文件中试用下面的示例。

```markdown
设 $\newcommand{\vect}[1]{\mathbf{#1}}\vect{x}\in\Q^n$，见式 $\eqref{norm}$。

$$
\begin{equation}
\lVert \vect{x} \rVert^2 = \sum_{i=1}^n x_i^2 \label{norm}
\end{equation}
$$
```

第一处公式定义了 `\vect`，后面的公式块可以直接使用。这里的 `\eqref{norm}` 显示 **(1)**，`\ref{norm}` 显示 **1**。若看到 `???`，请检查标签名是否匹配，以及目标公式是否有编号。要改用手动标签，可在 `\label{norm}` 前加上 `\tag{A}`。

## 在多个文件中共用宏

开启文档宏后，受信任工作区的每个文件夹分别使用自己的 `.vscode/paraflow/preamble.sty`。在命令面板（`Ctrl+Shift+P`）中搜索 **ParaFlow**。

1. 运行**打开工作区数学宏文件 (preamble.sty)**，打开或创建 UTF-8 文件。只写入宏定义，例如 `\newcommand{\setof}[1]{\left\{#1\right\}}`。
2. 每次手动编辑后，保存文件并运行**重新加载工作区数学宏**。可在该文件夹的 Markdown 文档中输入 `$\setof{a,b}$` 试用。
3. 要在文件夹之间迁移宏，可使用**导出工作区数学宏**和**导入工作区数学宏**。导入成功后立即生效。导出只复制已保存的宏文件。

更多示例见 [Markdown 语法展示](../examples/showcase.zh.md)。
