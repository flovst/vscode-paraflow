# 行内格式、链接、图片与注释

[文档索引](../../README.zh.md) · [English](../EN/inline-and-media.en.md)

ParaFlow 在实时预览中弱化管理行内 Markdown 标记，并提供符合写作直觉的链接编辑/跳转分离、图片点击显露源码与注释显隐控制。

## 使用

#### 行内格式与链接

<video src="../assets/videos/inline/inlinecode.mp4" controls=""></video>

https://github.com/user-attachments/assets/bdbbe12a-9635-4876-8ab1-59ded1e95fd9

光标未进入加粗（`**`）、斜体（`*`）、删除线（`~~`）或行内代码（`` ` ``）时，直接呈现干净的排版文本；当光标移入对应片段时，外侧源码符号以浅灰色柔和显露，便于精确增删边界，离开后立即收起。

对于 Markdown 链接、自动链接与标题锚点链接：

- **普通单击**（默认）：将光标落入点击处并展开链接源码进行编辑，避免修改链接文字时误触发浏览器或跳转
- **`Ctrl + 单击`**（macOS 为 `Cmd + 单击`）：直接打开外部网页、工作区相对 Markdown 文件或跳转到同页标题
- **`Shift + 单击` / 鼠标拖动**：正常扩展文字选区
- 在阅读视图（ReadingView，`Ctrl + E`）中，普通单击直接执行链接导航

#### 图片与注释

<video src="../assets/videos/inline/edit-image.mp4" controls=""></video>

https://github.com/user-attachments/assets/5be62dbc-8ebd-48a1-83e5-295b76406eaf

独立成段的本地相对路径图片默认在正文中居中渲染，并与下方正文保持自然的排版留白。点击图片（或将光标移入图片行）即可临时显示 `![alt](path)` 源码以修改说明文字或路径，点击其它段落后立即恢复图片显示。

HTML 注释（`<!-- ... -->`）等隐藏注释在 ReadingView 中始终隐藏；在 LivePreview 中默认仅在光标进入注释区域编辑时显示源码，离开后隐藏以减少正文干扰。

## 设置

在 VS Code 设置 `@ext:flovst.paraflow` 的 **编辑与选择** 与 **表格与内容** 分组中调整：

| 设置项 | 用途 |
| --- | --- |
| `paraflow.editing.linkClickAction` | LivePreview 中普通单击链接的行为：`edit`（默认，编辑源码）或 `open`（直接打开目标） |
| `paraflow.images.center` | 独立图片居中显示（默认开启） |
| `paraflow.images.revealSource` | 编辑图片位置时显露 Markdown 源码（默认开启） |
| `paraflow.comments.display` | LivePreview 中注释的显示策略：`editing`（默认，仅编辑时显示）或 `always`（始终显示） |

## 示例

打开 [Markdown 语法展示](../examples/showcase.zh.md) 的“行内格式与链接”及“图片与注释”章节，尝试行内标记显隐、链接跳转与图片源码编辑。
