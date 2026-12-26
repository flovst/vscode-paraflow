# Lists and tasks

[Documentation](../../README.md) · [中文](../zh-CN/lists.zh.md)

ParaFlow manages item creation, multi-level indentation, and clean exits for unordered, ordered, and task lists—keeping markers and alignment intact while you focus on writing.

> Another everyday Typora staple when outlining structured notes.

## Use

![Indent and outdent list items, continue a numbered list and check off a task](../assets/videos/list/edit-list.gif)

[Watch the video](../assets/videos/list/edit-list.mp4)

In LivePreview, ParaFlow maintains list prefixes and indentation automatically; switch to SourceMode (`Ctrl + /`) whenever you want to edit raw list markers directly.

Common actions:

- **Enter:** create a sibling list item; on an empty item, outdent one level or exit the list cleanly into a body paragraph.
- **Shift+Enter:** add a continuation line or child paragraph inside the current list item.
- **Tab / Shift+Tab:** indent or outdent the current list item.
- **Backspace:** at the start of an empty list item, step out one level or convert to a regular paragraph.
- **Click a task checkbox:** toggle `- [ ]` and `- [x]` directly in the underlying `TextDocument`.

All list edits integrate with VS Code's native undo stack, so `Ctrl + Z` and `Ctrl + Y` restore both the Markdown source and caret position.

## Settings

Search Settings for `@ext:flovst.paraflow` under **Appearance**:

| Setting | Purpose |
| --- | --- |
| `paraflow.lists.markerStyle` | Unordered bullet shape: `layered` (default, cycling disc, circle, and square by depth), or fixed `disc`, `circle`, or `square` |

## Delimiters in source

When managing complex list continuations or prefix boundaries, structured editing may place an invisible zero-width space (`U+200B`, also compatible with Typora) to distinguish structural indentation from leading body spaces. LivePreview hides and protects managed prefixes, while SourceMode displays the exact characters.

## Examples

Try multi-level unordered, ordered, and task lists—along with empty-item exits and undo/redo—in the "Lists and tasks" section of the [Markdown syntax showcase](../examples/showcase.en.md). For lists nested inside quotes or Callouts, see [Quotes, callouts, and HTML blocks](containers.en.md).
