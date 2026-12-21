# ParaFlow for VS Code

[English](README.md) | 中文

ParaFlow 是一个尝试将 Typora 中的部分功能/体验迁移到 VS Code 中的插件，比如段落控制、list 编辑、公式编辑等。

![VS Code 中的 ParaFlow 使用 GitHub 深色主题展示公式、表格和笔记链接](docs/features/assets/images/paraflow-zh.png)

## 主要功能

### 段落

<video src="docs/features/assets/videos/paragraph/paragraph.mp4" controls=""></video>

https://github.com/user-attachments/assets/21717220-1f9f-4c7a-a0e4-872a2f486145

段落之间的一个空行显示为段间距，多出的空行可以继续编辑。

### 列表

<video src="docs/features/assets/videos/list/edit-list.mp4" controls=""></video>

https://github.com/user-attachments/assets/25828932-86f3-48bc-a9c2-c63bbea87d48

在普通列表和任务列表中，按 `Enter` 新建条目，用 `Tab` 和 `Shift+Tab` 调整层级。

### 表格

<video src="docs/features/assets/videos/table/edit-table.mp4" controls=""></video>

https://github.com/user-attachments/assets/132445f4-9213-47c7-b281-0b3b83441e6f

用工具栏调整单元格对齐方式，插入行或列。在 HTML 表格中，还可以拖选、合并和拆分单元格。

### 引用和 Callout

<video src="docs/features/assets/videos/quotes-and-callouts/create-quote.mp4" controls=""></video>

https://github.com/user-attachments/assets/9cef7668-1123-47f9-b341-5a07f16fc4b2

在引用中换行时自动补上 `>`，单击即可折叠或展开 Callout。

### 公式

<video src="docs/features/assets/videos/math/edit-math.mp4" controls=""></video>

https://github.com/user-attachments/assets/fd78f7bd-c333-46cd-90de-64f63b0bd5fc

用 KaTeX 离线预览公式，支持[复用宏、自动编号和按标签引用公式](docs/features/zh-CN/math.zh.md)。

### 代码块

<video src="docs/features/assets/videos/codeblock/create.mp4" controls=""></video>

https://github.com/user-attachments/assets/b255ef02-e3bb-4482-b258-900c5c589764

显示行号，长行自动折行。单击语言标签即可切换语法高亮。

### 阅读/源码视图

<video src="docs/features/assets/videos/views/change-view.mp4" controls=""></video>

https://github.com/user-attachments/assets/b48af45b-4ee4-48ae-a4b4-5152c4fcc1cc

按 `Ctrl+E` 切换阅读视图，按 `Ctrl+/` 切换源码视图。

### 其他功能

- 跟随 VS Code 配色，或选择[五套内置主题](docs/features/zh-CN/themes.zh.md)之一。
- 输入 `[[` [查找工作区笔记](docs/features/zh-CN/inline-and-media.zh.md#工作区-wiki-链接)或链接到标题。按住 `Ctrl` 单击打开链接（macOS 用 `Cmd`）。
- 离线预览 [Mermaid 图表](docs/features/zh-CN/code-blocks.zh.md#mermaid-图表)，点击图表编辑源码。
- 向本地笔记粘贴截图或拖入文件，[附件](docs/features/zh-CN/inline-and-media.zh.md#附件)保存在笔记旁。
- 右键设置文本和段落格式，或插入链接、表格、代码块与公式。
- 用 `Ctrl+F` 搜索全文，包括表格和折叠的 Callout。
- 点击状态栏查看字数和预计阅读时间。

[功能指南](docs/README.zh.md) · [Markdown 示例](docs/features/examples/showcase.zh.md)

## 安装

1. 在 VS Code 中按 `Ctrl+Shift+P` 打开命令面板，运行 **扩展：从 VSIX 安装…**，选择 `paraflow-0.1.3.vsix`。
2. 打开 Markdown 文件，运行 **View: Reopen Editor With…**，选择 **ParaFlow**。如需设为该类型文件的默认编辑器，选择 **Configure default editor**。

在 VS Code 设置中搜索 `@ext:flovst.paraflow` 即可查看全部选项。

<details>
<summary>从源码构建</summary>

使用 Node.js 22.13 或更高版本和 pnpm 11.25.0，在项目目录运行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm run build
pnpm test
pnpm run package:vsix
```

生成的 VSIX 位于 `dist/`。

</details>

## 反馈

欢迎[提交问题](https://github.com/flovst/vscode-paraflow/issues)，请附上 VS Code 版本、复现步骤和一小段 Markdown 示例。
