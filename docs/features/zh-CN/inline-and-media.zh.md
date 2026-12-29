# 行内格式、链接、图片与注释

[文档索引](../../README.zh.md) · [English](../EN/inline-and-media.en.md)

实时预览会显示光标所在位置的 Markdown 标记，方便直接编辑链接、图片和格式。

## 使用

### 行内格式与链接

<video src="../assets/videos/inline/inlinecode.mp4" controls=""></video>

https://github.com/user-attachments/assets/bdbbe12a-9635-4876-8ab1-59ded1e95fd9

光标未进入加粗（`**`）、斜体（`*`）、删除线（`~~`）或行内代码（`` ` ``）时，直接呈现干净的排版文本；当光标移入对应片段时，外侧源码符号以浅灰色柔和显露，便于精确增删边界，离开后立即收起。

对于 Markdown 链接、自动链接与标题锚点链接：

- **普通单击**（默认）：将光标落入点击处并展开链接源码进行编辑，避免修改链接文字时误触发浏览器或跳转
- **`Ctrl + 单击`**（macOS 为 `Cmd + 单击`）：直接打开外部网页、工作区相对 Markdown 文件或跳转到同页标题
- **`Shift + 单击` / 鼠标拖动**：正常扩展文字选区
- 在阅读视图（ReadingView，`Ctrl + E`）中，普通单击直接执行链接导航

## 工作区 Wiki 链接

打开工作区文件夹，在实时预览或源码视图中输入 `[[` 和笔记名的一部分。用方向键选择候选，按 `Enter` 或 `Tab` 补全，按 `Esc` 关闭。要选择标题，在方括号内输入 `#`。

| Markdown | 目标 |
| --- | --- |
| `[[计划]]` | 当前工作区文件夹中的“计划”笔记 |
| `[[项目/计划#范围\|项目范围]]` | “项目/计划”中的“范围”标题，显示为“项目范围” |
| `[[#摘要]]` | 本篇笔记中的“摘要”标题 |

在两种编辑视图中按住 `Ctrl` 单击打开链接（macOS 用 `Cmd`），阅读视图直接单击。遇到同名笔记时从列表选择路径，补全时会自动补入必要的路径。多根工作区中，每个文件夹分别索引 `.md` 和 `.markdown` 文件。

## 附件

在受信任的本地或 Remote SSH 工作区中，向已保存的笔记粘贴截图、拖入文件，或运行 **ParaFlow: 插入附件…**。默认情况下，`实验记录.md` 的附件会放在同级的 `实验记录.assets` 文件夹中。截图按笔记名和时间命名，拖入的文件保留原名，遇到重名时追加序号，如 `图 1.png`。

将 `paraflow.attachments.directory` 设为 `images/{{noteFileName}}` 可按笔记分目录，设为 `/images/{{date}}` 可在工作区根目录按日期存放。将 `paraflow.attachments.fileName` 设为 `{{timestamp}}-{{originalFileName}}` 可在原名前添加时间戳，扩展名自动保留。在 VS Code 中移动或重命名笔记时，笔记专属的附件目录随之移动，重名时自动追加序号。共享目录保留原位。

在同一工作区根目录内移动整个文件夹时，其他笔记中指向这些附件的相对链接也会更新。

图片会插入为 Markdown 图片，其他文件会插入相对链接。撤销会移除插入的 Markdown，已保存的文件仍然保留。

## 本地视频与折叠块

将视频标签单独放在一行，用相对笔记的路径引用工作区内的视频。实时预览和阅读视图都可播放。在实时预览中，聚焦播放器后按 `F2` 编辑源码。

```html
<video src="media/demo.mp4" controls></video>
```

点击摘要展开或收起正文。在 Markdown 正文前后各留一个空行，即可放入多个段落、链接和围栏代码块。

```md
<details>
<summary>构建说明</summary>

运行**构建**并打开输出目录。

</details>
```

## 图片与注释

<video src="../assets/videos/inline/edit-image.mp4" controls=""></video>

https://github.com/user-attachments/assets/5be62dbc-8ebd-48a1-83e5-295b76406eaf

独立成段的本地相对路径图片默认在正文中居中渲染，并与下方正文保持自然的排版留白。点击图片（或将光标移入图片行）即可临时显示 `![alt](path)` 源码以修改说明文字或路径，点击其它段落后立即恢复图片显示。

实时预览默认显示 HTML 注释（`<!-- ... -->`）。将 `paraflow.comments.display` 设为 `editing` 后，仅在编辑或选中注释时显示。阅读视图始终隐藏注释。

## 设置

在 VS Code 设置 `@ext:flovst.paraflow` 的 **编辑与选择** 与 **表格与内容** 分组中调整：

| 设置项 | 用途 |
| --- | --- |
| `paraflow.editing.linkClickAction` | LivePreview 中普通单击链接的行为：`edit`（默认，编辑源码）或 `open`（直接打开目标） |
| `paraflow.images.center` | 独立图片居中显示（默认开启） |
| `paraflow.images.revealSource` | 编辑图片位置时显露 Markdown 源码（默认开启） |
| `paraflow.comments.display` | 实时预览中可选 `always`（默认，始终显示）或 `editing`（编辑或选中时显示） |

## 示例

打开 [Markdown 语法展示](../examples/showcase.zh.md) 的“行内格式与链接”及“图片与注释”章节，尝试行内标记显隐、链接跳转与图片源码编辑。
