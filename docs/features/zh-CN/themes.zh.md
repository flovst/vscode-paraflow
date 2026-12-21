# 正文主题与排版

[文档索引](../../README.zh.md) · [English](../EN/themes.en.md)

ParaFlow 提供跟随 VS Code 宿主配色以及 5 套离线内置的经典 Typora 风格正文主题，切换后立即作用于 LivePreview、ReadingView 和 SourceMode，无需重载窗口，也不会打断当前编辑位置或选区。

## 使用

在命令面板或编辑器右上角的 **…** 菜单运行 **ParaFlow: 选择正文主题**。用方向键预览，按 `Enter` 应用，按 `Escape` 恢复原主题。

- **VS Code**（`vscode`，默认）：自动跟随当前 VS Code 浅色、深色或高对比度工作台配色
- **GitHub**（`github`）：清爽的文档排版，适合技术笔记与日常写作
- **Newsprint**（`newsprint`）：暖色调衬线报纸风格，适合长文阅读与沉浸写作
- **Night**（`night`）：柔和深色正文主题
- **Pixyll**（`pixyll`）：宽留白与醒目标题比例的现代博客排版
- **Whitey**（`whitey`）：居中大标题与紧凑正文的极简风格

运行 **ParaFlow: 选择正文配色**，可以让 GitHub、Newsprint、Pixyll 和 Whitey 跟随 VS Code 明暗变化，也可以指定浅色或深色。Night 始终使用深色。切换工作台的明暗时，选择“跟随 VS Code”的主题会立即更新。文本选区的底色跟随正文配色。

所有内置主题的样式表与配套字体（以及 KaTeX 公式字体）均随插件本地打包，完全离线可用。菜单栏、查找面板、QuickPick 与状态栏等外围控件继续保持 VS Code 原生外观。

## 排版细节覆盖

![ParaFlow 原生设置页](../assets/images/paraflow-settings.png)

在选定主题的基础上，可以在 VS Code 设置 `@ext:flovst.paraflow` 的 **外观** 分组中按个人屏幕习惯覆盖单项排版参数（留空或重置即恢复主题默认值）：

| 设置项 | 用途 |
| --- | --- |
| `paraflow.theme` | 选择正文主题：`vscode`、`github`、`newsprint`、`night`、`pixyll`、`whitey` |
| `paraflow.appearance.colorScheme` | 跟随 VS Code（`auto`）、浅色（`light`）或深色（`dark`） |
| `paraflow.appearance.fontFamily` | 自定义正文字体族名称；留空时使用当前主题字体 |
| `paraflow.appearance.fontSize` | 正文字号（`10`–`48` 像素）；留空跟随主题 |
| `paraflow.appearance.fontWeight` | 正文字重（`100`–`900`）；留空跟随主题 |
| `paraflow.appearance.contentWidth` | 正文最大版心宽度（`280`–`2400` 像素）；留空跟随主题 |
| `paraflow.appearance.lineHeight` | 正文行高倍数（`1`–`3`）；留空跟随主题 |
| `paraflow.appearance.accentColor` | 链接与控件强调色（`#RRGGBB` 格式）；留空跟随主题 |

配置修改会实时热更新到已打开的文档；若当前正在使用中文输入法选词，更新会自动推迟到本次组合输入提交后再应用，避免打断候选框。

## 示例

打开 [Markdown 语法展示](../examples/showcase.zh.md)，依次切换 `GitHub`、`Newsprint`、`Pixyll`、`Whitey` 与 `Night`，对比标题、表格、代码块、公式和段间距在不同主题下的排版风格。
