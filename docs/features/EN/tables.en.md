# Markdown and HTML tables

[Documentation](../../README.md) · [中文](../zh-CN/tables.zh.md)

ParaFlow provides Typora-style auto-sized table layout, a floating toolbar above the active table, and unified visual editing for both standard Markdown tables and HTML tables (including multi-cell drag selection, cell merging, vertical alignment, and source formatting).

## Use

<video src="../assets/videos/table/edit-table.mp4" controls=""></video>

https://github.com/user-attachments/assets/132445f4-9213-47c7-b281-0b3b83441e6f

Click a cell in LivePreview to edit it. Drag the left edge of a table to move a row, or the top edge to move a column. Release the mouse to drop it at the highlighted line.

- **Automatic column sizing:** distributes column widths based on cell content, paired with theme-aware borders, header styling, and High Contrast support.
- **Floating table toolbar:**
  - Grid dimensions picker to add or resize rows and columns
  - Horizontal alignment (left, center, right) and vertical alignment controls
  - `Markdown` / `HTML` format indicator and conversion trigger
  - `...` More actions menu (integrated with VS Code's native QuickPick for inserting/deleting rows and columns, sorting, copying, or formatting table source—canceling the picker restores focus and the exact caret offset inside your cell) and a delete-table button
- **Full-source search integration:** when `Ctrl + F` matches text inside a table, ParaFlow temporarily reveals the table's underlying source so every match is highlighted accurately, then restores the rendered table once you leave search.

#### HTML tables and cell merging

<video src="../assets/videos/table/merge-cell.mp4" controls=""></video>

https://github.com/user-attachments/assets/044fbbb4-59a6-41f0-8828-3070c0591ccd

HTML tables share the same cell editing and IME composition handling as Markdown tables, while adding:

- `Shift + Click` or mouse drag selection across multiple cells (including editing and rectangular range selection across `rowspan` and `colspan` merged cells)
- **Merged cells and table properties:** supports `rowspan`/`colspan` layout, vertical alignment, and range operations via the inline `Table properties` panel
- **Automatic HTML upgrade:** applying HTML-only formatting such as vertical alignment or cell merging to a Markdown table converts supported tables cleanly to standard HTML
- **Convert to Markdown** from the table toolbar’s `HTML` menu. If merged cells or formatting require changes, review the list and cancel or confirm the conversion. Merged content stays in the top-left cell, other covered cells stay empty, and a missing header gets a new blank row. Press `Ctrl + Z` once to restore the original table.
- **Native undo and redo:** every cell edit, row insertion, conversion, or merge integrates with VS Code's `Ctrl + Z` / `Ctrl + Y` history while preserving cell focus

## Settings

Search Settings for `@ext:flovst.paraflow` under **Tables and Content**:

| Setting | Purpose |
| --- | --- |
| `paraflow.tables.wordWrap` | Wrap long lines inside table cells (on by default; turn off for horizontal scrolling on wide tables) |
| `paraflow.tables.confirmMerge` | Prompt for confirmation before merging HTML cells when non-primary cell text would be discarded (on by default) |

`paraflow.editing.disableSelectedTextDrag` under **Editing and Selection** also protects selected text inside table cells from accidental drag-moving. Table typography and borders follow the active [content theme](themes.en.md).

## Examples

Open the "Markdown and HTML tables" section of the [Markdown syntax showcase](../examples/showcase.en.md) to try column alignments, `rowspan` HTML tables, the floating toolbar, and the `...` native action picker.
