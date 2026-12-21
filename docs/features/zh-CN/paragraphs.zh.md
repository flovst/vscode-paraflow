# 段落、换行与标题

[文档索引](../../README.zh.md) · [English](../EN/paragraphs.en.md)

ParaFlow 在实时预览（LivePreview）中将段落之间的单个源码空行渲染为不可编辑的段间距，而连续多个空行会保留为可以落光标编辑的“空段落”。

> 这是 Typora 中最顺手的设计之一，也是 ParaFlow（Paragraph-Flow）名字的起点。

此外，还可以在不改动 Markdown 源码字符的前提下调整正文首行缩进、段间距以及 `<br>` 换行提示。

## 使用

#### 段落与换行

<video src="../assets/videos/paragraph/paragraph.mp4" controls=""></video>

https://github.com/user-attachments/assets/21717220-1f9f-4c7a-a0e4-872a2f486145

默认按键行为与 Typora 保持一致：

- `Enter`：插入两个换行，新建独立段落并展示段间距
- `Shift + Enter`：插入单个换行，在同一段落内另起一行

段落之间的单个空行仅承担排版间距，上下移动光标时不会在空隙上多停一次；连续按下两次 `Enter` 则会保留出一行可编辑的空段落。文档末尾同样提供自然的落点，点击或导航不会提前改写文件末尾换行。

#### 标题

<video src="../assets/videos/paragraph/heading.mp4" controls=""></video>

https://github.com/user-attachments/assets/811a66da-0659-4e0b-aa29-cc6e892a58a2

输入 `### ` 等前缀创建标题后，标题样式在后续增删文字时保持稳定，不会因光标进出而跳回 `#` 源码字符。需要调整标题标记或层级时，可按 `Ctrl + /` 切换到源码视图（SourceMode）直接修改，再按 `Ctrl + /` 回到原位置。

## 设置

在 VS Code 设置中搜索 `@ext:flovst.paraflow`，于 **编辑与选择** 分组中调整：

| 设置项 | 用途 |
| --- | --- |
| `paraflow.editing.paragraphIndent` | 正文段落首行缩进两字符（默认关闭） |
| `paraflow.editing.paragraphSpacing` | 正文段落间距，单位为 `em`；留空时跟随当前正文主题 |
| `paraflow.editing.htmlBreakMarkers` | 显示 `<br>` 等 HTML 换行标签的辅助标记（默认开启） |
| `paraflow.editing.disableSelectedTextDrag` | 禁止拖动已选中文字搬移内容，保留普通拖选（默认开启） |
| `paraflow.editing.hideCaretWhileDragSelecting` | 鼠标拖选文字期间隐藏闪烁光标（默认开启） |

首行缩进与段间距仅改变视觉排版，不会向 Markdown 文件写入多余空格或空行。正文字体、字号与行高见[正文主题与排版](themes.zh.md)。

## 示例

打开 [Markdown 语法展示](../examples/showcase.zh.md)，对比折行段落、独立段间距、可编辑空段落、`<br>` 换行与多级标题的显示效果。列表内部的续行与退缩进见[列表与任务](lists.zh.md)。
