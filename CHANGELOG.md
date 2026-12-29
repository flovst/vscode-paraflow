# Changelog

## Unreleased

- Open a selection from VS Code’s Markdown text editor in LivePreview, including matches inside link destinations.
- Choose MathJax for formulas in both previews or keep the default KaTeX renderer.
- Preview Graphviz DOT, ECharts JSON and ABC notation locally. Click a preview to edit its source.
- Import a theme ZIP, preview it in ParaFlow Themes and export the original package.
- Enable CSS snippets per trusted workspace folder and see changes when you save.
- Move a note or folder in VS Code and keep relative attachment links in other notes up to date. A name collision leaves the existing folder intact.
- Save edits from your local Markdown app while large attachments download over SSH.

## 0.1.5

- Press `Ctrl+Shift+O` in a trusted Remote SSH workspace to edit a note in your local Markdown app. Save to sync changes back, compare conflicting edits and resume after a disconnect.
- Choose attachment folders and filenames for local and remote notes. Moving a note in VS Code updates its links and moves its dedicated attachment folder.
- Set which attachments download in the background and the size limit per file. Replacing an image in the local copy refreshes both previews.
- Drag rows and columns in Markdown and HTML tables with a moving preview and a drop indicator that follows the target at different zoom levels.
- Improve Callout spacing in both previews, list and heading alignment, Mermaid arrows and numbered equations.
- Fix caret visibility at the end of long notes, selection across blocks, saving on focus changes and clicks in status bar menus.
- Refresh the English and Chinese guides with a shorter overview and updated demos.

## 0.1.4

- Use singular English units for a single word, character, line or minute in document statistics. Selection counts follow the document total, as in `1 / 3 Words`.

## 0.1.3

- Complete Wiki links and headings as you type. Follow aliases, choose between matching notes and pick up file changes in the current workspace folder.
- Render Mermaid diagrams offline in LivePreview and ReadingView. Click a diagram to edit its source and see changes as you type.
- Paste screenshots or drop files into local notes. ParaFlow stores the files beside each note and inserts relative Markdown links.
- Format text and paragraphs or insert content from the VS Code context menu. Right-click a link, image, code block or Callout for related actions.
- Keep nested list markers round or square at fractional zoom levels and retain list and quote alignment around display math.
- Play local HTML videos and expand Markdown sections with paragraphs and fenced code in both previews.
- Click the word count or view name in the status bar to open a menu in the active editor. Use the arrow keys and Enter to make a selection.
- Choose a theme, set an accent color or restore the default on the new Themes page. GitHub, Newsprint, Pixyll and Whitey can follow the workbench or stay light or dark.
- Zoom the document to 80%, 100% or 120% without resizing the workbench. Adjust the width and alignment of tabs in body text.
- Show comments by default in LivePreview. Choose when to reveal them in Settings.
- Keep Wiki links formatted when a selection passes across them and update long notes more efficiently while scrolling.
- Improve selection and caret visibility in SourceMode, table edge handles and text dragging in LivePreview.
- Match selection highlights to the content colors, even when the workbench uses the opposite color scheme.
- Keep source line numbers aligned when a theme font finishes loading and headings wrap in narrow editor groups.
- Recenter the extension icon and remove duplicate video URLs from the Marketplace overview.

## 0.1.2

- Updated the English and Chinese descriptions of ParaFlow and its Typora-style editing features.

## 0.1.1

- Restored the full README with feature examples and demo links on the Marketplace.

## 0.1.0 · First public release

- Write, read, and edit Markdown source in one VS Code tab.
- Edit nested lists, tasks, quotes, and tables directly in live preview.
- Preview math offline, share macros across a workspace, and reference numbered equations.
- Follow links to headings across files and search inside tables and folded Callouts.
- Follow VS Code’s colors or choose one of five built-in themes.

## 0.0.4 · Private preview

- Keep typing outside closed code fences when removing an empty list item. Preserve the starting number and authored blank lines when leaving a list.
- Restore the caret after undo and redo across editing modes, and keep the latest settings when input composition ends.
- Keep tall tables and the paragraph below them in view while typing. Reuse unchanged cells, limit code highlighting to nearby blocks and batch word counts.
- Follow heading links within and across files in reading and editing views. Reuse open tabs when jumping to a different heading in the same file.
- Add math shortcuts, document and workspace macros, automatic numbering options and opt-in equation references.
- Reuse unchanged lists, quotes, and equations when typing in long documents. Keep task checkboxes and fold buttons aligned after edits.
- Keep the status bar menu open when focus returns to the editor. Start math macro imports in the active workspace folder.
- Restore native draft comparisons and table focus on VS Code 1.100 when ParaFlow is the default Markdown editor.

## 0.0.3 · Private preview

- Keep the caret on the editable paragraph after leaving a list and redoing the change.
- Keep surrounding text in place when a space turns a paragraph into a list item.
- Reuse line positions when navigating long documents.
- Retain all five themes and bundled fonts in a smaller installation package.

## 0.0.2 · Private preview

- Added live preview, source editing and reading in one Markdown tab, with native saving, history and status bar controls.
