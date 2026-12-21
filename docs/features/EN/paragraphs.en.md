# Paragraphs, line breaks, and headings

[Documentation](../../README.md) · [中文](../zh-CN/paragraphs.zh.md)

In LivePreview, ParaFlow renders a single blank line between paragraphs as non-editable paragraph spacing, while multiple consecutive blank lines remain available as editable empty paragraphs.

> One of Typora's most natural writing touches, and the origin of the name ParaFlow (Paragraph-Flow).

You can also adjust first-line indentation, paragraph spacing, and `<br>` break hints visually without modifying the underlying Markdown characters.

## Use

#### Paragraphs and line breaks

<video src="../assets/videos/paragraph/paragraph.mp4" controls=""></video>

https://github.com/user-attachments/assets/21717220-1f9f-4c7a-a0e4-872a2f486145

Default keyboard behavior matches Typora:

- **Enter:** insert two newlines to start a separate paragraph with paragraph spacing.
- **Shift+Enter:** insert a single newline to continue on a new line inside the same paragraph.

A single blank source line serves purely as layout spacing so vertical arrow navigation steps directly between paragraphs without pausing on an empty gap. Pressing `Enter` twice in a row preserves an editable empty paragraph line. Document-end navigation also provides a clean trailing caret without appending extra newlines prematurely.

#### Headings

<video src="../assets/videos/paragraph/heading.mp4" controls=""></video>

https://github.com/user-attachments/assets/811a66da-0659-4e0b-aa29-cc6e892a58a2

Once a heading is created (for example with `### `), its typography stays stable during subsequent editing instead of jumping back to raw `#` markers whenever the caret enters the line. To inspect or change the heading markers directly, press `Ctrl + /` to switch to SourceMode and `Ctrl + /` again to return.

## Settings

Search Settings for `@ext:flovst.paraflow` and open **Editing and Selection**:

| Setting | Purpose |
| --- | --- |
| `paraflow.editing.paragraphIndent` | Indent the first line of body paragraphs by two characters (off by default) |
| `paraflow.editing.paragraphSpacing` | Space between paragraphs in `em`; leave empty to follow the active theme |
| `paraflow.editing.htmlBreakMarkers` | Display visual hints for `<br>` HTML break tags (on by default) |
| `paraflow.editing.disableSelectedTextDrag` | Prevent dragging selected text to move it while keeping normal drag selection (on by default) |
| `paraflow.editing.hideCaretWhileDragSelecting` | Hide the blinking caret during mouse drag selection (on by default) |

First-line indentation and paragraph spacing affect visual layout only without writing extra spaces or blank lines into your Markdown file. For font family, font size, and line height, see [Content themes and typography](themes.en.md).

## Examples

Open the [Markdown syntax showcase](../examples/showcase.en.md) to compare wrapped lines, paragraph spacing, editable empty paragraphs, `<br>` breaks, and multi-level headings. For continuation lines and outdenting inside lists, see [Lists and tasks](lists.en.md).
