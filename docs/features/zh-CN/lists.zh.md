# 列表与任务

[文档索引](../../README.zh.md) · [English](../EN/lists.en.md)

ParaFlow 为无序列表、有序列表和任务列表（Task）提供富文本式的条目创建、多级缩进与退出管理，编辑正文时不会意外破坏列表标记和层级对齐。

> 同样是写长笔记时最常依赖的 Typora 体验之一。

## 使用

<video src="../assets/videos/list/edit-list.mp4" controls=""></video>

https://github.com/user-attachments/assets/25828932-86f3-48bc-a9c2-c63bbea87d48

在 LivePreview 中，列表前缀与缩进由 ParaFlow 自动维护；需要直接批量改动标记字符时，随时可按 `Ctrl + /` 切到 SourceMode。

常用操作：

- `Enter`：新建同级列表项；若当前列表项为空，则逐级退缩进或退出列表回到普通正文段落
- `Shift + Enter`：在当前列表项内部创建续行或子段落
- `Tab` / `Shift + Tab`：增加或减少列表项的缩进层级
- `Backspace`：在空列表项开头退回上一层级或转为正文段落
- 点击任务复选框：直接切换 `- [ ]` 与 `- [x]` 状态，并同步更新底层 `TextDocument`

所有列表结构变更都接入 VS Code 原生历史，按 `Ctrl + Z` / `Ctrl + Y` 可准确撤销或重做并恢复光标位置。

## 设置

在 VS Code 设置 `@ext:flovst.paraflow` 的 **外观** 分组中调整：

| 设置项 | 用途 |
| --- | --- |
| `paraflow.lists.markerStyle` | 无序列表符号形状：`layered`（默认，按嵌套深度依次切换实心圆、空心圆、方块），或固定为 `disc`、`circle`、`square` |

## 源码中的分隔符说明

在维护复杂的列表续行或前缀边界时，结构化编辑可能在部分列表前缀位置使用不可见的零宽空格（`U+200B`，Typora 亦兼容该写法）区分结构缩进与正文空格。LivePreview 会隐藏并保护受管理的前缀，切换到 SourceMode 时可查看真实源码。

## 示例

在 [Markdown 语法展示](../examples/showcase.zh.md) 的“列表与任务”一节中尝试多级无序、有序和任务列表的缩进、空项退出与撤销重做。容器内部的嵌套列表见[引用、Callout 与 HTML 块](containers.zh.md)。
