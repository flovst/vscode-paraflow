# Markdown 与 HTML 表格

[文档索引](../../README.zh.md) · [English](../EN/tables.en.md)

ParaFlow 提供类似 Typora 的自动列宽排版与顶部快捷工具栏，并同时支持标准 Markdown 表格与 HTML 表格（包含跨行跨列合并、垂直对齐与源码整理）的可视化编辑。

## 使用

<video src="../assets/videos/table/edit-table.mp4" controls=""></video>

https://github.com/user-attachments/assets/132445f4-9213-47c7-b281-0b3b83441e6f

在实时预览中，点击单元格就能编辑。拖动表格左边缘调整行顺序，拖动上边缘调整列顺序。松开鼠标时，行或列会移到指示线的位置。

- **自动布局**：根据单元格实际内容长度动态分配列宽，并提供清晰的表头、条纹与主题边框适配（含高对比度主题）
- **顶部快捷浮窗**：
  - 网格尺寸调整（行列增减）
  - 水平对齐（左对齐、居中、右对齐）与垂直对齐
  - `Markdown` / `HTML` 类型指示与一键转换
  - `...` 更多操作菜单（接入 VS Code 原生 QuickPick 搜索面板，可执行插入/删除行列、排序、复制或格式化源码等操作，取消菜单后自动恢复原单元格焦点与精确光标位置）与删除表格按钮
- **全文查找联动**：按 `Ctrl + F` 命中表格单元格时，自动临时展开对应表格源码并高亮匹配位置，离开查找后自动恢复表格视图

#### HTML 表格与单元格合并

<video src="../assets/videos/table/merge-cell.mp4" controls=""></video>

https://github.com/user-attachments/assets/044fbbb4-59a6-41f0-8828-3070c0591ccd

HTML 表格保持与 Markdown 表格一致的单元格输入与中文输入法体验，并额外支持：

- `Shift + 单击` 或鼠标跨格拖选（含跨行 `rowspan` / 跨列 `colspan` 合并格的矩形范围识别与直接编辑）
- **单元格合并、拆分与行列属性**：支持跨行跨列合并格排版与垂直对齐，并可在表格属性面板（`Table properties`）中按行列范围批量选择、移动或调整单元格
- **自动升级为 HTML**：对普通 Markdown 表格应用垂直对齐或单元格合并等需要 HTML 表达的操作时，自动将其转换为规范的 HTML 表格
- **转换为 Markdown**。打开表格工具栏的 `HTML` 菜单。合并格、独有样式等无法保留时，先检查列出的变化，再取消或确认强制转换。合并格内容保留在左上角，其余位置留空。缺少完整表头时会在上方新增空表头。按一次 `Ctrl + Z` 即可恢复原表。
- **原生撤销重做**：无论单元格输入、行列增删还是合并转换，均可通过 `Ctrl + Z` / `Ctrl + Y` 原生撤销与重做，并保持单元格编辑焦点

## 设置

在 VS Code 设置 `@ext:flovst.paraflow` 的 **表格与内容** 分组中调整：

| 设置项 | 用途 |
| --- | --- |
| `paraflow.tables.wordWrap` | 表格单元格内长文本自动换行（默认开启；关闭后宽表格支持横向滚动） |
| `paraflow.tables.confirmMerge` | 合并 HTML 单元格可能丢弃非首格内容时弹出确认提示（默认开启） |

此外，在 **编辑与选择** 中的 `paraflow.editing.disableSelectedTextDrag` 同样作用于表格单元格，防止选区文字被误拖动搬移。表格字体与线条配色由当前[正文主题](themes.zh.md)控制。

## 示例

在 [Markdown 语法展示](../examples/showcase.zh.md) 的“Markdown 与 HTML 表格”一节中，尝试三种列对齐、跨行 `rowspan` HTML 表格、顶部浮窗以及 `...` 原生操作菜单。
