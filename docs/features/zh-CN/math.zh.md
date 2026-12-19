# 公式

[文档索引](../../README.zh.md) · [English](../EN/math.en.md)

ParaFlow 提供行内公式实时预览与类似 Typora 的数学公式块编辑，内置完整 KaTeX 样式与离线字体，无需联网即可渲染。

## 使用

<video src="../assets/videos/math/edit-math.mp4" controls=""></video>

在 LivePreview 中编辑数学公式：

- **行内公式（`$...$`）**：平时直接渲染为排版公式；点击或将光标移入公式时展开源码并同步显示公式预览，光标离开后自动收起源码。
- **公式块（`$$...$$`）**：渲染时隐藏首尾 `$$` 边界标记，避免日常修改内容时误删定界符；点击进入块内即可编辑多行 LaTeX 源码，离开后恢复居中公式排版。需要改动 `$$` 边界本身时，可按 `Ctrl + /` 在 SourceMode 中修改。

在阅读视图（ReadingView，`Ctrl + E`）中，所有公式保持只读渲染，并支持通过 `Ctrl + F` 按底层 LaTeX 源码全文检索定位。

## 设置

公式颜色与字号自动适配当前[正文主题](themes.zh.md)（包括浅色与深色主题下的源码编辑对比度），无需额外配置即可开箱使用。

## 示例

在 [Markdown 语法展示](../examples/showcase.zh.md) 的“公式”一节中查看并编辑欧拉公式、定积分与矩阵/注意力公式块示例。
