# 引用、Callout 与 HTML 块

[文档索引](../../README.zh.md) · [English](../EN/containers.en.md)

对于引用块（Quote）、Callout 等容器结构，ParaFlow 自动接管前缀与边界管理：

- 自动维护每行的 `>` 前缀，无需手动补齐或清理
- 支持 `Enter`、`Shift + Enter`、`Backspace` 等自然分段与退出快捷键
- 容器内部同样支持多段落间距与多级嵌套列表，编辑手感与外部正文保持一致

对于 HTML 块，除 [HTML 表格](tables.zh.md) 外，还支持 `<details>` 与 `<summary>` 折叠块的直接预览与嵌套 Markdown 编辑。

## 使用

#### 引用与 Callout

**创建引用块并转换为 Callout**

<video src="../assets/videos/quotes-and-callouts/create-quote.mp4" controls=""></video>

https://github.com/user-attachments/assets/9cef7668-1123-47f9-b341-5a07f16fc4b2

在空行输入 `> ` 即可进入引用块编辑；按 `Enter` 在引用内继续分段，在空引用行连续回车或退格即可退出容器。切换到 SourceMode（`Ctrl + /`）将首行改为 `> [!note] 标题` 等标记后切回 LivePreview，即会渲染为 Callout。

**容器内编辑与折叠**

<video src="../assets/videos/quotes-and-callouts/edit-callout.mp4" controls=""></video>

https://github.com/user-attachments/assets/433084b8-3219-4da4-845b-f6998cfb6f2a

Callout 内可混合包含多个段落与嵌套列表。对于带 `+` / `-` 折叠标记（如 `> [!warning]- 标题`）的 Callout，点击标题栏折叠图标即可展开或收起正文；折叠状态下使用 `Ctrl + F` 搜索命中内部文字时也会自动展开。

**Callout 样式对比**

![Callout 样式对比](../assets/images/callout-styles.png)

Callout 默认在左侧显示竖条。你可以在设置中切换为带底色和图标的卡片。

#### HTML `<details>` 折叠块

<video src="../assets/videos/html/details.mp4" controls=""></video>

https://github.com/user-attachments/assets/e328354b-a22e-40ea-a629-9d52786a0a82

ParaFlow 支持紧邻书写的 `<details>` 与 `<summary>` HTML 块实时预览与折叠切换；鼠标移入折叠区域时显示淡淡的悬浮范围提示，点击内容区域（或按 `F2`、`Ctrl + 单击` `<summary>` 标题）即可展开 HTML 源码修改，离开后恢复折叠块渲染。

## 设置

在 VS Code 设置 `@ext:flovst.paraflow` 的 **编辑与选择** 分组中调整：

| 设置项 | 用途 |
| --- | --- |
| `paraflow.editing.calloutStyle` | 在实时预览中使用左侧竖条或带底色的卡片 |
| `paraflow.editing.detailsHoverBackground` | 鼠标悬停在 `<details>` 折叠区域时高亮背景范围（默认开启） |

容器内的字体、字号与正文配色跟随当前[正文主题](themes.zh.md)。

## 示例

打开 [Markdown 语法展示](../examples/showcase.zh.md) 的“引用、Callout 与折叠块”一节，体验多层引用、可折叠 Callout 以及 `<details>` 块的交互。
