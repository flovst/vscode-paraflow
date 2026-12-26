# ParaFlow for VS Code

[English](README.md) | 中文

ParaFlow 是一个尝试将 Typora 中的部分功能/体验迁移到 VS Code 中的插件，比如段落控制、list 编辑、公式编辑等。

![用 ParaFlow 编辑列表、公式和表格，折叠 Callout 并切换视图](docs/features/assets/videos/demo.gif)

[视频版（MP4）](docs/features/assets/videos/demo.mp4) · [功能介绍](docs/README.zh.md) · [Markdown 示例](docs/features/examples/showcase.zh.md)

## 使用

在 VS Code 的扩展里搜索 [ParaFlow](https://marketplace.visualstudio.com/items?itemName=flovst.paraflow) 安装，也可以从 [Releases](https://github.com/flovst/vscode-paraflow/releases) 下载 VSIX。

打开 Markdown 文件，右键单击编辑器标签，选择 **重新打开编辑器的方式…** → **ParaFlow**。也可以在这里将 ParaFlow 设为默认编辑器。

- 按 `Enter` 新建[列表项](docs/features/zh-CN/lists.zh.md)，用 `Tab` 和 `Shift+Tab` 调整层级。
- 拖动[表格](docs/features/zh-CN/tables.zh.md)的行或列调整顺序，点击[公式](docs/features/zh-CN/math.zh.md)或 [Mermaid 图表](docs/features/zh-CN/code-blocks.zh.md#mermaid-图表)编辑源码。
- 输入 `[[` 可以[查找笔记或链接到标题](docs/features/zh-CN/inline-and-media.zh.md#工作区-wiki-链接)。
- 在本地或 Remote SSH 笔记中粘贴、拖入或选择文件，自定义[附件目录和文件名](docs/features/zh-CN/inline-and-media.zh.md#附件)。
- 按 `Ctrl+Shift+O` [用本机默认应用编辑 Remote SSH 笔记](docs/features/zh-CN/views-and-integration.zh.md#原生文件协同输入保护与外部打开)，保存后自动回写。
- 按 `Ctrl+E` 切换阅读视图，`Ctrl+/` 切换源码视图。

在设置中搜索 `@ext:flovst.paraflow` 可以调整[段间距](docs/features/zh-CN/paragraphs.zh.md)、[Callout 样式](docs/features/zh-CN/containers.zh.md)和[正文主题](docs/features/zh-CN/themes.zh.md)等。

![GitHub 深色主题下的 ParaFlow](docs/features/assets/images/paraflow-zh.png)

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
