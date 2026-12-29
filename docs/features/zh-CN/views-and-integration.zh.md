# 视图、搜索与 VS Code 集成

[文档索引](../../README.zh.md) · [English](../EN/views-and-integration.en.md)

ParaFlow 在同一个 VS Code 标签页内提供三种无缝切换的视图，同时将底层文件读写、撤销历史、自动保存与冲突比较全部交由 VS Code 原生 `TextDocument` 管理。

- **LivePreview（实时预览）**：默认结构化编辑视图，所见即所得地处理段落、列表、表格、公式与代码块
- **ReadingView（阅读视图）**：只读排版视图，禁止修改正文与任务框，完整保留文字选择、复制、链接跳转与全文查找
- **SourceMode（源码视图）**：与 LivePreview 共享同一编辑器实例的 Typora 风格源码视图，提供靠正文对齐的紧凑行号、连续当前行高亮、空白字符显示与语法高亮；同时仍可通过“在侧边打开 VS Code 源码”打开独立的原生文本编辑器并排对照

## 切换视图与状态栏菜单

![切换视图和状态栏统计单位](../assets/videos/views/change-view.gif)

[视频版](../assets/videos/views/change-view.mp4)

在正文区域用快捷键切换视图时，ParaFlow 会保留阅读位置和编辑光标。

| 当前视图 | 按 `Ctrl + /` | 按 `Ctrl + E` |
| --- | --- | --- |
| LivePreview | SourceMode | ReadingView |
| ReadingView | SourceMode | LivePreview |
| SourceMode | LivePreview | ReadingView |

> 快捷键严格限定在 ParaFlow 正文焦点内生效：在查找框、命令面板、集成终端或普通 VS Code 源码标签中，`Ctrl + E` 与 `Ctrl + /` 均保持 VS Code 原生行为。

使用 VS Code 的 **键盘快捷方式** 搜索 `@ext:flovst.paraflow`，可改绑或移除默认快捷键。编辑正文时，`Ctrl+B` 和 `Ctrl+I` 切换粗体和斜体，`Ctrl+1` 至 `Ctrl+6` 设置标题级别。若已有 `Ctrl+E Ctrl+E` 等组合键，VS Code 会等待第二键。可以给 `paraflow.toggleReading` 另选一个没有冲突的快捷键。

**状态栏菜单**

悬停在视图或统计项上，可直接选择提示中的模式或统计单位。提示紧邻状态项，适合右侧栏展开时使用。

点击 VS Code 状态栏的**文档统计**或**当前视图模式**，菜单会在当前编辑器内打开。可以直接点击选项，也可以用方向键移动，按 `Enter` 确认或 `Escape` 关闭。分栏时，菜单会在当前活动的分栏内打开。

- **统计口径**：基于完整 Markdown 源码并按文档版本缓存。`auto` 模式下含汉字文档显示非空白字符数，纯西文显示词数；菜单内同时列出预计阅读分钟数、源码行数、词数与字符数，一键切换主显示指标。选中文字时统一按 `选区量 / 全文量 单位` 显示。
- **模式切换**：标出当前视图与对应快捷键，点击直接切换。

## 右键菜单

在实时预览或源码视图中右键单击正文，也可以按键盘上的菜单键。用方向键进入子菜单，按 `Esc` 返回。使用**文本格式**设置选中文字的样式，使用**段落格式**切换标题、列表和引用，或通过**插入**添加链接、表格、代码块和公式块。

右键单击链接或图片可以打开目标或复制地址，右键单击代码块可以复制源码。在实时预览中，右键单击 Callout 可以更改类型，也可以折叠或展开支持折叠的 Callout。表格单元格保留行列操作和对齐菜单。

## 全文源码搜索与复制粘贴

![查找折叠标注中的文字，切换到 Newsprint 和 Night，再回到 GitHub](../assets/videos/views/search-and-themes.gif)

[视频版](../assets/videos/views/search-and-themes.mp4)

- 按 `Ctrl+F` 查找 Markdown 源码，用 `Enter` 跳到匹配项。支持区分大小写和正则表达式，编辑时还可以替换。三种视图都可以查找注释、折叠的 Callout 和表格中的内容。跳到表格时会临时显示源码，离开后恢复预览。
- 搜索结果在 VS Code 文本编辑器中打开时，保留选区，按 `F1` 运行 `ParaFlow: LivePreview`。ParaFlow 会高亮同一处文字，命中链接地址时会展开对应源码。
- **复制与粘贴**：LivePreview 默认采用 `smart` 智能粘贴以保留富文本/Markdown 结构，SourceMode 默认采用 `exact` 精确纯文本粘贴；两者均可在设置中单独切换。

## 原生文件协同、输入保护与外部打开

- **设为默认 Markdown 编辑器**：点击编辑器右上角面包屑栏的 **Text Editor / ParaFlow** 下拉框（或运行 **View: Reopen Editor With…**），选择 **Set Default for '\*.md'** 即可将 ParaFlow 设为默认打开方式。
  ![设为默认 Markdown 编辑器](../assets/images/default-editor-picker.png)
- 按 `Ctrl + S` 保存、`Ctrl + Z` 撤销、`Ctrl + Y` 或 `Ctrl + Shift + Z` 重做。自动保存沿用 VS Code 的 `files.autoSave` 设置。遇到外部修改冲突时，可对比两份内容或另存当前草稿。
- **未完成输入法恢复**：中文组合输入期间若意外关闭窗口且系统未发送结束事件，待定拼音与输入前源码会自动写入工作区存储的 `pending-input` 副本；重开文件时可通过通知或菜单中的 **ParaFlow: 恢复未完成输入** 查看找回。
- **用系统默认应用打开**（`Ctrl + Shift + O`）会先保存当前 Markdown 文件。在受信任的 Remote SSH 工作区中，本机默认应用保存后会自动回写远程笔记。两边同时修改时，可比较版本并选择保留哪一份。
  - 正文先打开，引用的工作区附件在后台下载。单个附件默认上限为 10 MB，可在 `paraflow.external.maxAttachmentMB` 和 `paraflow.external.attachmentTypes` 调整大小和类型。
  - 在本地副本旁新增并引用的附件按[附件设置](inline-and-media.zh.md#附件)上传。断线时保留本地修改，保持窗口打开即可自动重试。重启后用同一快捷键重新打开笔记。
  - 如果同一附件在两端都被修改，ParaFlow 会保留两份文件，供你手动比较。
- **导出并打开本地 Markdown 副本** 在本机扩展宿主中可用，适用于本地、远程和虚拟文档。用标签页的 `...` 菜单选择新文件名。副本采用 UTF-8 编码，包含当前未保存的编辑。导出不会覆盖已有文件、复制附件或保存原文。取消选择不会创建副本。

## 设置

在 VS Code 设置 `@ext:flovst.paraflow` 的 **源码视图**、**表格与内容** 与 **状态栏** 分组中调整：

| 分组 | 主要设置项 | 用途 |
| --- | --- | --- |
| 源码视图 | `paraflow.source.lineNumbers`、`lineNumberStyle`、`lineNumberPosition` | 开关源码行号，切换 `compact`（仅当前行与整十行）或 `all`（全部行号），以及靠正文左缘（`body-left`）或编辑器左缘对齐 |
| 正文排版 | `paraflow.editing.bodyTabMode`、`paraflow.editing.bodyTabSize` | 选择固定宽度（`fixed`）或对齐到下一个制表位（`tab-stops`）。宽度可设为 2–32 列，默认为 8 列。 |
| 源码视图 | `paraflow.source.activeLine`、`whitespace`、`newlineMarkers`、`indentGuides`、`tabSize`、`scrollLimit` | 控制当前行连续高亮、空白符、换行符标记、缩进参考线、Tab 宽度与文末滚动边界 |
| 表格与内容 | `paraflow.paste.livePreview`、`paraflow.paste.source`、`closeCodeFences` | 分别设置实时预览和源码视图的粘贴策略（`smart` / `exact`）及未闭合代码围栏补全 |
| 状态栏 | `paraflow.statistics.enabled`、`statistics.metric`、`mode.enabled`、`mode.display` | 独立开关统计与模式状态栏项，设置默认统计单位（`auto` / `characters` / `words` / `lines` / `minutes`）与模式显示样式（图标、文字或组合） |

## 示例

打开 [Markdown 语法展示](../examples/showcase.zh.md)，依次按 `Ctrl + E` 和 `Ctrl + /` 对比三种视图，尝试选中一段混排文字观察右下角 `选区 / 全文` 统计变化，或通过标签右上角更多菜单体验 **在侧边打开 VS Code 源码** 双栏实时联动。
