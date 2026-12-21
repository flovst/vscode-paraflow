---
title: ParaFlow Markdown 语法展示
tags:
  - paraflow
  - showcase
---

# Markdown 语法展示

在 VS Code 中使用 **ParaFlow** 打开此文件，体验实时预览（LivePreview）、阅读视图（ReadingView，`Ctrl+E`）和源码视图（SourceMode，`Ctrl+/`）。

这一段包含足够长的中英文混排文字，用于在常规宽度的编辑器窗口中自然折行。你可以对比同一段落内部折行之间的行距，以及两个独立 Markdown 段落之间更宽的段间距。

## 行内格式与链接

普通文字、**粗体**、*斜体*、***粗斜体***、~~删除线~~、`行内代码`。

转义字符：\*星号\*、\# 井号、\[方括号\] 与 \\ 反斜杠。

链接示例：[中文文档索引](../../README.zh.md)、[跳转到表格](#markdown-与-html-表格)、[ParaFlow 仓库](https://github.com/flovst/vscode-paraflow)。默认单击编辑链接源码，`Ctrl+单击` 打开目标。

用 Wiki 链接跳到[[#代码块|本页示例]]或[[showcase.en#Lists and tasks|英文版列表示例]]。

## 标题与换行

### 三级标题

第一行末尾使用 `<br>` 创建段内显式换行。<br>第二行仍然属于同一个段落。

#### 四级标题

上方与下方各保留单个源码空行作为段间距；下方连续空行则会保留出一行可编辑的空段落：



空段落之后的正文。

## 列表与任务

- 第一项无序列表
- 第二项无序列表
  - 嵌套子列表项
  - 另一个子列表项
- 包含 **粗体** 与 `代码` 的列表项

1. 第一项有序列表
2. 第二项有序列表
   1. 嵌套有序子项
   2. 第二个有序子项

- [x] 已完成任务
- [ ] 待处理任务
  - [ ] 嵌套子任务

## 引用、Callout 与折叠块

> 这是一个普通引用块。
>
> 引用块内部同样支持多段落间距与列表：
>
> - 引用内的第一项
> - 引用内的第二项

> [!note] 提示 Callout
> Callout 内的正文与列表保持一致的间距。你可以在设置中切换竖条和卡片样式。

> [!warning]- 可折叠 Callout（点击展开）
> 折叠状态下按 `Ctrl+F` 搜索隐藏文字时，ParaFlow 会自动定位并展开命中内容。

<details open>
  <summary>HTML 折叠块（点击展开或收起详情）</summary>
  <p>折叠区域内支持段落与行内格式预览；单击正文（或按 <code>F2</code>、<code>Ctrl+单击</code> 标题）可编辑 HTML 源码。</p>
  <div><strong>支持特性：</strong>实时预览折叠切换与鼠标悬停范围高亮。</div>
</details>

## 代码块

```typescript
interface EditorStats {
  characters: number;
  words: number;
  lines: number;
  minutes: number;
}

const sample: EditorStats = { characters: 620, words: 185, lines: 128, minutes: 2 };
```

~~~mermaid
flowchart LR
  A[草稿] --> B[审阅] --> C[定稿]
~~~

## Markdown 与 HTML 表格

| 视图模式 | 切换快捷键 | 主要用途 |
| :--- | :---: | ---: |
| LivePreview | `Ctrl+/` 或 `Ctrl+E` | 结构化正文实时编辑 |
| ReadingView | `Ctrl+E` | 只读浏览、复制与全文查找 |
| SourceMode | `Ctrl+/` | 完整 Markdown 源码与行号编辑 |

<table>
  <thead>
    <tr>
      <th>分组</th>
      <th>项目</th>
      <th>说明</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td rowspan="2">HTML 表格</td>
      <td>跨行合并</td>
      <td>支持单元格合并、拆分与垂直对齐</td>
    </tr>
    <tr>
      <td>原生历史</td>
      <td>所有表格操作均可通过 Ctrl+Z 撤销</td>
    </tr>
  </tbody>
</table>

## 公式

行内公式：$e^{i\pi} + 1 = 0$，以及高斯积分 $\int_{-\infty}^{+\infty} e^{-x^2}\,\mathrm{d}x = \sqrt{\pi}$。

$$
\operatorname{Attention}(Q, K, V) = \operatorname{softmax}\!\left(\frac{QK^{\top}}{\sqrt{d_k}}\right)V
$$

## 图片与注释

![ParaFlow 展示图片](../assets/images/showcase-banner.svg)

<!-- 这条 HTML 注释在阅读视图中隐藏，在实时预览中可按设置仅在编辑时显示。 -->

图片下方保持正常的段落留白，点击图片本身即可在实时预览中查看并修改路径。
