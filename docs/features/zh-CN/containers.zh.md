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

![从引用创建 Callout](../assets/videos/quotes-and-callouts/create-quote.gif)

[视频版](../assets/videos/quotes-and-callouts/create-quote.mp4)

在空行输入 `> ` 开始引用，按 `Enter` 继续写，在引用的空行按 `Enter` 或 `Backspace` 退出。

按 `Ctrl+/` 切换到源码视图，在引用开头插入一行 `> [!tip]+ Sunset`，再按一次 `Ctrl+/` 就可以看到 Callout。

**容器内编辑与折叠**

![编辑 Callout 中的多级列表，折叠和展开 Callout](../assets/videos/quotes-and-callouts/edit-callout.gif)

[视频版](../assets/videos/quotes-and-callouts/edit-callout.mp4)

Callout 里也可以写多段文字和多级列表。在类型后加上 `+` 或 `-`，比如 `> [!note]+ 观察记录`，就可以点击标题旁的箭头折叠或展开。用 `Ctrl+F` 查找时，按 `Enter` 跳到结果会自动展开对应的 Callout。

**Callout 样式对比**

![Callout 样式对比](../assets/images/callout-styles.png)

默认样式在左侧显示竖条，切换到 `obsidian` 可以加上底色。两种样式在实时预览和阅读视图中都生效。

#### HTML `<details>` 折叠块

<video src="../assets/videos/html/details.mp4" controls=""></video>

https://github.com/user-attachments/assets/e328354b-a22e-40ea-a629-9d52786a0a82

ParaFlow 支持紧邻书写的 `<details>` 与 `<summary>` HTML 块实时预览与折叠切换；鼠标移入折叠区域时显示淡淡的悬浮范围提示，点击内容区域（或按 `F2`、`Ctrl + 单击` `<summary>` 标题）即可展开 HTML 源码修改，离开后恢复折叠块渲染。

## 设置

在 VS Code 设置 `@ext:flovst.paraflow` 的 **编辑与选择** 分组中调整：

| 设置项 | 用途 |
| --- | --- |
| `paraflow.editing.calloutStyle` | 选择左侧竖条（`default`）或带底色的卡片（`obsidian`） |
| `paraflow.editing.detailsHoverBackground` | 鼠标悬停在 `<details>` 折叠区域时高亮背景范围（默认开启） |

容器内的字体、字号与正文配色跟随当前[正文主题](themes.zh.md)。

## 示例

打开 [Markdown 语法展示](../examples/showcase.zh.md) 的“引用、Callout 与折叠块”一节，体验多层引用、可折叠 Callout 以及 `<details>` 块的交互。
