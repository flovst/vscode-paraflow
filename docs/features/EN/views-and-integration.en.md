# Views, search, and VS Code integration

[Documentation](../../README.md) · [中文](../zh-CN/views-and-integration.zh.md)

ParaFlow provides three views inside a single VS Code tab while delegating file storage, undo/redo history, Auto Save, and conflict comparison to VS Code's native `TextDocument`.

- **LivePreview:** the default structured editor for paragraphs, lists, tables, math, and code blocks.
- **ReadingView:** a read-only rendered view that prevents accidental edits or task toggles while preserving selection, copying, link navigation, and full-source search.
- **SourceMode:** a Typora-inspired source view sharing the same editor instance as LivePreview—complete with body-aligned compact line numbers, continuous active-line highlighting, whitespace indicators, and syntax highlighting. You can also open an independent native VS Code text editor side by side via **Open VS Code Source Beside**.

## Switching views and status bar menus

<video src="../assets/videos/views/change-view.mp4" controls=""></video>

https://github.com/user-attachments/assets/b48af45b-4ee4-48ae-a4b4-5152c4fcc1cc

When focus is inside the ParaFlow document canvas, two shortcuts switch across all six view transitions in milliseconds while preserving scroll position and caret selection:

| Current view | Press `Ctrl + /` | Press `Ctrl + E` |
| --- | --- | --- |
| LivePreview | SourceMode | ReadingView |
| ReadingView | SourceMode | LivePreview |
| SourceMode | LivePreview | ReadingView |

> Shortcuts are scoped strictly to ParaFlow content focus: pressing `Ctrl + E` or `Ctrl + /` inside the Find widget, Quick Open, the integrated terminal, or a regular VS Code text editor preserves VS Code's native bindings.

Search for `@ext:flovst.paraflow` in **Keyboard Shortcuts** to reassign or remove defaults. In editable body text, `Ctrl+B` and `Ctrl+I` toggle bold and italic, and `Ctrl+1` through `Ctrl+6` set the heading level. If a chord such as `Ctrl+E Ctrl+E` uses the same first key, VS Code waits for the second key. Assign `paraflow.toggleReading` an unused shortcut to keep both actions available.

**Status bar menus**

Hover over either status item to choose a view or a statistic directly from its tooltip. The choices stay next to the item when a sidebar is open.

Click **document statistics** or the **active view mode** on the VS Code status bar. A menu opens in the active editor, even in a split view. Click an item or use the arrow keys and press `Enter`. Press `Escape` to close the menu.

- **Statistics:** computed from the full Markdown source and cached per document version. In `auto` mode, documents containing Han characters display non-whitespace character counts, while alphabetic documents display word counts; the menu lists estimated reading minutes, source lines, words, and characters simultaneously. Non-empty selections display as `selection / total unit`.
- **Display mode:** marks the active view and shortcuts for one-click switching.

## Context menu

In LivePreview or SourceMode, right-click the document or press the Menu key. Use the arrow keys to open a submenu and `Esc` to go back. Use **Text Formatting** to style the selection, **Paragraph Formatting** to change headings, lists and quotes, or **Insert** to add a link, table, code block or math block.

Right-click a link or image to open it or copy its address. A code block offers **Copy Code**. In LivePreview, right-click a Callout to change its type or toggle a foldable Callout. Table cells keep their own row, column and alignment actions.

## Full-source search and clipboard paste

<video src="../assets/videos/views/search-and-themes.mp4" controls=""></video>

https://github.com/user-attachments/assets/ebd2875d-343d-4358-8c57-26550d7a30d4

- **Full-source search (`Ctrl + F`):** searches the complete underlying Markdown source across all three views (with regex, case sensitivity, and replace in editable views). Matches locate offscreen content in long files, hidden comments, folded Callouts (auto-expanded on navigation), and Markdown/HTML tables (temporarily revealing matched table source and restoring the rendered table afterward).
- **Copy and paste:** LivePreview defaults to `smart` paste to preserve rich text and Markdown structure, whereas SourceMode defaults to `exact` plain-text paste; each view can be configured independently.

## Native file sync, input safety, and external open

- **Set as default Markdown editor:** click the **Text Editor / ParaFlow** dropdown on the right side of the breadcrumb bar (or run **View: Reopen Editor With…**) and select **Set Default for '\*.md'**.
  ![Set ParaFlow as default Markdown editor](../assets/images/default-editor-picker.png)
- Use `Ctrl + S` to save, `Ctrl + Z` to undo and `Ctrl + Y` or `Ctrl + Shift + Z` to redo. ParaFlow follows `files.autoSave`. If a file changes elsewhere while you edit it, compare the draft with the file or save a copy of the draft.
- **Unfinished IME recovery:** if a window closes mid-composition before the OS emits `compositionend`, pending preedit text and the starting source snapshot are saved to workspace storage (`pending-input`). Reopening the file offers **ParaFlow: Recover Unfinished Input** so you can inspect or copy the pending text without corrupting the Markdown file.
- **Open in System Default Application** (`Ctrl + Shift + O`) waits for pending input, saves a modified local Markdown document, then opens it in the associated app.
- **Export Local Markdown Copy and Open** works from the local extension host for local, remote and virtual documents. Choose a new filename from the tab's `...` menu. The UTF-8 copy includes unsaved edits. Export leaves the original and existing files untouched and omits attachments. Cancel the picker to skip creating a copy.

## Settings

Search Settings for `@ext:flovst.paraflow` under **SourceMode**, **Tables and Content**, and **Status Bar**:

| Group | Key settings | Purpose |
| --- | --- | --- |
| SourceMode | `paraflow.source.lineNumbers`, `lineNumberStyle`, `lineNumberPosition` | Toggle source line numbers, choose `compact` (current line and multiples of 10) or `all`, and align to `body-left` or `editor-left` |
| Body text | `paraflow.editing.bodyTabMode`, `paraflow.editing.bodyTabSize` | Choose a fixed width (`fixed`) or align to the next tab stop (`tab-stops`). Set a width of 2–32 columns. The default is 8. |
| SourceMode | `paraflow.source.activeLine`, `whitespace`, `newlineMarkers`, `indentGuides`, `tabSize`, `scrollLimit` | Configure continuous active-line highlight, visible whitespace, newline markers, indent guides, tab width, and end-of-file scroll limit |
| Tables and Content | `paraflow.paste.livePreview`, `paraflow.paste.source`, `closeCodeFences` | Configure `smart` vs. `exact` paste per view and auto-closing unfinished code fences |
| Status Bar | `paraflow.statistics.enabled`, `statistics.metric`, `mode.enabled`, `mode.display` | Toggle statistics and mode status items, pick the primary metric (`auto` / `characters` / `words` / `lines` / `minutes`), and choose icon/text display |

## Examples

Open the [Markdown syntax showcase](../examples/showcase.en.md), switch across all three views with `Ctrl + E` and `Ctrl + /`, select mixed text to check `selection / total` statistics, or run **Open VS Code Source Beside** from the tab `...` menu for synchronized dual-pane editing.
