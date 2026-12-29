# 代码块

[文档索引](../../README.zh.md) · [English](../EN/code-blocks.en.md)

ParaFlow 为围栏代码块（Fenced Code Blocks）提供：

- 自动隐藏首尾 ` ``` ` 围栏标记，避免误删边界
- 代码块内独立行号显示
- 长代码行自动折行或横向滚动切换
- 右下角（或右上角）语言标识与快捷切换控件
- 语法高亮、代码复制与智能粘贴围栏补全

## 使用

<video src="../assets/videos/codeblock/create.mp4" controls=""></video>

https://github.com/user-attachments/assets/b255ef02-e3bb-4482-b258-900c5c589764

在 LivePreview 空行输入 ` ``` ` 加语言名称（如 ` ```typescript `）并回车即可创建代码块。创建后三反引号围栏自动隐藏，可通过代码块角落的语言标签查看或更改语法高亮语言，也可按 `Ctrl + /` 切换到 SourceMode 直接编辑围栏源码。

**自动折行显示**

![代码块自动折行与语言标签](../assets/images/codeblock-wrap.png)

开启自动折行（默认开启）时，超长代码行会在代码块容器内自动换为多行显示，行为与 VS Code 编辑器的 Word Wrap 一致；关闭后则显示横向滚动条。

## 图表与乐谱

将围栏代码块的语言设为 `mermaid`、`dot` 或 `graphviz`（DOT）、`echarts`（JSON 配置）或 `abc`（乐谱）。ParaFlow 在本地绘制预览，配色跟随正文主题。

~~~mermaid
flowchart LR
  A[草稿] --> B[审阅] --> C[定稿]
~~~

在实时预览中单击图表，源码下方会显示随输入更新的预览。遇到语法错误时可以直接修改源码，修正后图表会重新显示。光标移出代码块后只保留图表。阅读视图显示图表，源码视图保留完整围栏。

~~~dot
digraph { 笔记 -> 草稿 -> 审阅 }
~~~

~~~echarts
{"xAxis":{"data":["A","B"]},"yAxis":{},"series":[{"type":"bar","data":[3,5]}]}
~~~

## 设置

在 VS Code 设置 `@ext:flovst.paraflow` 的 **表格与内容** 分组中调整：

| 设置项 | 用途 |
| --- | --- |
| `paraflow.codeBlocks.lineNumbers` | 显示代码块行号（默认开启） |
| `paraflow.codeBlocks.wordWrap` | 代码块内长行自动折行（默认开启） |
| `paraflow.codeBlocks.languageLabel` | 代码语言标签位置：`bottom-right`（默认右下角）、`top-right`（右上角）或 `off`（隐藏） |
| `paraflow.paste.closeCodeFences` | 智能粘贴时自动补全未闭合的代码围栏（默认关闭） |

代码块底色、边框与等宽字体随当前[正文主题](themes.zh.md)切换；粘贴行为详见[视图、搜索与 VS Code 集成](views-and-integration.zh.md)。

## 示例

打开 [Markdown 语法展示](../examples/showcase.zh.md) 的“代码块”一节，查看行号、语法高亮、语言标签与长行折行效果。
