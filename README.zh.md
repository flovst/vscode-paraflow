# ParaFlow for VS Code

[English](README.md) | 中文

ParaFlow 是一个将 Typora 式的无干扰正文排版与结构化编辑体验带入 VS Code 的 Markdown 插件，涵盖段落间距、多级列表、Markdown/HTML 表格、数学公式与同标签三视图切换，同时由 VS Code 原生管理底层文件、撤销历史与自动保存。

## 主要功能

##### 段落

<video src="docs/features/assets/videos/paragraph/paragraph.mp4" controls=""></video>

将段落之间的单个源码空行渲染为自然的段间距（这也是 ParaFlow 名字的由来），连续空行则保留为可编辑的空段落。

##### 列表

<video src="docs/features/assets/videos/list/edit-list.mp4" controls=""></video>

像富文本编辑器一样用 `Enter`、`Tab` / `Shift+Tab` 管理无序、有序与任务列表的层级和空项退出。

##### 表格

<video src="docs/features/assets/videos/table/edit-table.mp4" controls=""></video>

提供自动列宽、顶部快捷对齐与行列工具栏，并完整支持 HTML 表格（含跨格拖选、单元格合并与拆分）。

##### 引用和 Callout

<video src="docs/features/assets/videos/quotes-and-callouts/create-quote.mp4" controls=""></video>

自动维护 `>` 引用前缀与容器内段落、列表排版，支持可折叠 Callout 与 `<details>` 块预览。

##### 公式

<video src="docs/features/assets/videos/math/edit-math.mp4" controls=""></video>

提供行内公式实时预览与隐藏 `$$` 边界的公式块编辑，内置离线 KaTeX 字体。

##### 代码块

<video src="docs/features/assets/videos/codeblock/create.mp4" controls=""></video>

自动隐藏三反引号围栏，支持行号、长行折行与角落语言切换控件。

##### 阅读/源码视图

<video src="docs/features/assets/videos/views/change-view.mp4" controls=""></video>

在同一标签页内用 `Ctrl+E`（阅读视图）与 `Ctrl+/`（源码视图）毫秒级切换，并在状态栏提供紧凑的统计与模式菜单。

其它特性：

- 标题稳定编辑、行内格式灰色标记显隐、居中图片点击显露源码与注释显隐控制。
- [内置正文主题与排版调整](docs/features/zh-CN/themes.zh.md)：可跟随 VS Code 配色，或选用离线打包的 GitHub、Newsprint、Night、Pixyll、Whitey 主题，自定义字体、版心宽度与行高。
- 单击链接编辑源码，`Ctrl+单击`（macOS 为 `Cmd+单击`）打开外部链接、相对文档或页内标题。
- `Ctrl+F` 全文源码搜索：覆盖长文档屏幕外内容、折叠 Callout（自动展开）与表格源码高亮。
- 原生 `TextDocument` 协同：共享 VS Code 保存、自动保存与 `Ctrl+Z` 撤销栈；支持侧边并排打开原生源码、并发冲突原生 Diff 比对、未完成中文输入恢复，以及 `Ctrl+Shift+O` 保存并用系统默认应用打开。
- 搜索设置 `@ext:flovst.paraflow` 可调整全部 40 项细分配置。完整说明见[中文功能文档](docs/README.zh.md)与[语法展示文档](docs/features/examples/showcase.zh.md)。

## 安装

#### 从 VSIX 安装

1. 在桌面版 VS Code 中打开命令面板（`Ctrl+Shift+P`），运行 **扩展：从 VSIX 安装...**（**Extensions: Install from VSIX…**），选择 `paraflow-0.0.3.vsix`。
2. 打开任意 `.md` 或 `.markdown` 文件，点击右上角面包屑栏的编辑器类型下拉框（或运行 **视图：重新打开编辑器的方式...** / **View: Reopen Editor With…**），选择 **ParaFlow**；也可在子菜单中设为 `*.md` 的默认编辑器。
3. 点击右下角状态栏切换模式，或使用快捷键 `Ctrl+/`（源码视图）与 `Ctrl+E`（阅读视图）。

<details>
<summary>从源码构建</summary>

需要 Node.js 20+（推荐 Node.js 24）与 pnpm 11.25.0。在源码目录执行：

```sh
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm run build
pnpm test
pnpm run package:vsix
```

打包生成的 `.vsix` 位于 `dist/` 目录。

</details>

## 其它

#### 已知限制与说明

- 当前为内部预览版（`0.0.3`），主要在 Windows 桌面版 VS Code（`^1.100.0`）上开发与验收；macOS、Linux 及 SSH/WSL/容器等远程环境仍待全面实机验证。
- VS Code 受限工作区（Restricted Mode）可能阻止自定义编辑器激活，信任对应文件夹后即可正常使用。
- 暂未内置 Mermaid 图表渲染（保留代码块源码显示）、跨工作区 `[[Wiki 链接]]` 索引及外部自定义主题包导入管理器。
- ParaFlow 采用 [AGPL-3.0-or-later](LICENSE) 许可。第三方资源的来源和适用条款见[第三方声明](THIRD-PARTY-NOTICES.md)及[主题与字体声明](themes/typora/NOTICE.txt)。

## 开发与反馈

遇到问题或有改进建议时，欢迎附上 VS Code 版本、复现步骤、预期/实际表现以及最小 Markdown 示例。

```sh
pnpm run typecheck     # TypeScript 类型检查
pnpm run build         # 构建扩展宿主、Webview 与编辑内核
pnpm test              # 运行单元测试与 DOM 行为回归
pnpm run test:host     # 运行隔离 VS Code 宿主集成测试
pnpm run package:vsix  # 构建 VSIX 安装包
pnpm run test:package  # 安装 VSIX 并在隔离环境中运行宿主测试
```
