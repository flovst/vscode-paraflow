const zh: Readonly<Record<string, string>> = {
  "Table toolbar": "表格工具栏",
  "Table actions": "表格操作",
  "More table actions": "更多表格操作",
  "Resize table": "调整表格大小",
  "Table size": "表格大小",
  "Table properties": "表格属性",
  "Choose table dimensions": "选择表格大小",
  "Table source format": "表格源码格式",
  "Horizontal column alignment": "列水平对齐",
  "Vertical column alignment": "列垂直对齐",
  "Align left": "左对齐",
  "Align center": "居中对齐",
  "Align right": "右对齐",
  "Align top": "顶端对齐",
  "Align middle": "垂直居中",
  "Align bottom": "底端对齐",
  Alignment: "对齐",
  Rows: "行数",
  Columns: "列数",
  "Press Enter to apply": "按 Enter 应用",
  Table: "表格",
  Source: "源码",
  "Table auto wrap": "表格自动换行",
  "Insert row above": "在上方插入行",
  "Select entire row": "选中整行",
  "Select entire column": "选中整列",
  "Insert row below": "在下方插入行",
  "Delete rows": "删除行",
  "Move row up": "上移行",
  "Move row down": "下移行",
  "Insert column left": "在左侧插入列",
  "Insert column right": "在右侧插入列",
  "Delete columns": "删除列",
  "Move column left": "左移列",
  "Move column right": "右移列",
  "Delete table": "删除表格",
  "Copy source": "复制源码",
  "Copy table source": "复制表格源码",
  "Format source": "整理源码",
  "Format table source": "整理表格源码",
  "Convert to HTML": "转换为 HTML",
  "Convert to Markdown": "转换为 Markdown",
  "Conversion unavailable.": "当前无法转换表格。",
  "Conversion rejected: {reason}": "无法转换：{reason}",
  "Remove vertical alignment before converting the table to Markdown.":
    "请先移除垂直对齐，再将表格转换为 Markdown。",
  "Spanning cells cannot be represented in Markdown.":
    "Markdown 表格无法保留合并的单元格。",
  "Select rows": "选择行",
  "Select columns": "选择列",
  "Insert row": "插入行",
  "Insert column": "插入列",
  "Move rows": "移动行",
  "Move columns": "移动列",
  "Merge cells": "合并单元格",
  "Unmerge cells": "拆分合并单元格",
  "Merge will discard content or attributes from {count} cells.":
    "合并将丢弃其余 {count} 个单元格的内容或属性。",
  "Confirm merge": "确认合并",
  Cancel: "取消",
  "Merge cancelled.": "已取消合并。",
  "First row": "起始行",
  "Last row": "结束行",
  "First column": "起始列",
  "Last column": "结束列",
  "Row destination": "目标行",
  "Column destination": "目标列",
  "Row group": "行组",
  "Rows to change": "编辑行",
  "Columns to change": "编辑列",
  "Row position": "行位置",
  "Column position": "列位置",
  "Row destination is the insertion position after removing the selected rows.":
    "目标行是移除所选行后的插入位置。",
  "Column destination is the insertion position after removing the selected columns.":
    "目标列是移除所选列后的插入位置。",
  "Selection unavailable.": "无法建立选区。",
  "Selected cells: rows {rows}, columns {columns}":
    "已选单元格：第 {rows} 行，第 {columns} 列",
  "Selected cells: none": "未选择单元格范围",
  "Resize not applied: remove non-empty cells with the row or column actions first.":
    "有内容或格式的行列请先通过行列操作删除。",
  "Only tables that preserve content can be converted.":
    "表格内容无法完整保留，因此未转换。",
};

export function tableLabel(document: Document, message: string): string {
  return document.documentElement
    ?.getAttribute("lang")
    ?.toLowerCase()
    .startsWith("zh")
    ? (zh[message] ?? message)
    : message;
}
