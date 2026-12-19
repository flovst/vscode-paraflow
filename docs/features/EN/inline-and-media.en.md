# Inline formatting, links, images, and comments

[Documentation](../../README.md) · [中文](../zh-CN/inline-and-media.zh.md)

ParaFlow keeps inline Markdown syntax unobtrusive during LivePreview editing, separates link editing from link navigation, and supports click-to-edit centered images and comment visibility rules.

## Use

#### Inline formatting and links

<video src="../assets/videos/inline/inlinecode.mp4" controls=""></video>

Outside the active caret span, bold (`**`), italic (`*`), strikethrough (`~~`), and inline code (`` ` ``) display purely as formatted text. Moving the caret inside a span reveals its surrounding delimiters in muted gray so you can edit boundaries accurately, then hides them again once you move on.

For Markdown links, autolinks, and heading anchor links:

- **Plain click** (default): places the caret at the clicked position and reveals the link syntax for editing, avoiding accidental browser launches while editing link labels.
- **`Ctrl + Click`** (`Cmd + Click` on macOS): opens external URLs, relative workspace Markdown files, or in-document `#heading` targets.
- **`Shift + Click` / drag:** extends text selection normally.
- In ReadingView (`Ctrl + E`), a plain click navigates directly to the link target.

> Note: Standard relative Markdown links, external URLs, and in-page heading anchors are supported; workspace-wide `[[Wiki link]]` indexing is not yet implemented.

#### Images and comments

<video src="../assets/videos/inline/edit-image.mp4" controls=""></video>

Standalone relative images are centered by default with balanced paragraph spacing above and below. Click an image (or move the caret onto its line) in LivePreview to reveal its `![alt](path)` syntax for editing, then click another paragraph to return to the rendered image.

HTML comments (`<!-- ... -->`) stay hidden in ReadingView, and by default appear in LivePreview only while the caret is inside the comment span.

## Settings

Search Settings for `@ext:flovst.paraflow` under **Editing and Selection** and **Tables and Content**:

| Setting | Purpose |
| --- | --- |
| `paraflow.editing.linkClickAction` | Plain click behavior on LivePreview links: `edit` (default, edit source) or `open` (navigate immediately) |
| `paraflow.images.center` | Center standalone images (on by default) |
| `paraflow.images.revealSource` | Reveal Markdown image syntax when editing the image line (on by default) |
| `paraflow.comments.display` | Comment visibility in LivePreview: `editing` (default, show while editing) or `always` |

## Examples

Open the "Inline formatting and links" and "Images and comments" sections of the [Markdown syntax showcase](../examples/showcase.en.md) to try inline marker reveal, link navigation, and image source editing.
