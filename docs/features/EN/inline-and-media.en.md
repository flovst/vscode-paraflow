# Inline formatting, links, images, and comments

[Documentation](../../README.md) · [中文](../zh-CN/inline-and-media.zh.md)

LivePreview reveals the Markdown around the caret so you can edit links, images and formatting in place.

## Use

### Inline formatting and links

<video src="../assets/videos/inline/inlinecode.mp4" controls=""></video>

https://github.com/user-attachments/assets/bdbbe12a-9635-4876-8ab1-59ded1e95fd9

Outside the active caret span, bold (`**`), italic (`*`), strikethrough (`~~`), and inline code (`` ` ``) display purely as formatted text. Moving the caret inside a span reveals its surrounding delimiters in muted gray so you can edit boundaries accurately, then hides them again once you move on.

For Markdown links, autolinks, and heading anchor links:

- **Plain click** (default): places the caret at the clicked position and reveals the link syntax for editing, avoiding accidental browser launches while editing link labels.
- **`Ctrl + Click`** (`Cmd + Click` on macOS): opens external URLs, relative workspace Markdown files, or in-document `#heading` targets.
- **`Shift + Click` / drag:** extends text selection normally.
- In ReadingView (`Ctrl + E`), a plain click navigates directly to the link target.

## Workspace Wiki links

Open a workspace folder and type `[[` in LivePreview or SourceMode. Type part of a note name, choose a suggestion with the arrow keys and press `Enter` or `Tab`. Use `Esc` to dismiss the list. Type `#` inside the brackets to choose a heading.

| Markdown | Destination |
| --- | --- |
| `[[Plan]]` | A note named Plan in the current workspace folder |
| `[[Research/Plan#Scope\|project scope]]` | The Scope heading in Research/Plan, displayed as “project scope” |
| `[[#Summary]]` | The Summary heading in this note |

Use `Ctrl+Click` (`Cmd+Click` on macOS) in either editor or click in ReadingView. If several notes match, choose a path from the list. Suggestions include the path when needed. Each workspace folder has its own index of `.md` and `.markdown` files.

## Attachments

In a trusted local or Remote SSH workspace, paste a screenshot, drop files or run **ParaFlow: Insert Attachment…** in a saved note. By default, for `Plan.md`, ParaFlow creates `Plan.assets` alongside the note. Screenshots receive a timestamp. Dropped files keep their names, with a number added on collision, such as `draft 1.pdf`.

Set `paraflow.attachments.directory` to `images/{{noteFileName}}` beside the note or `/images/{{date}}` at the workspace root. Set `paraflow.attachments.fileName` to `{{timestamp}}-{{originalFileName}}` to prefix names with the time. ParaFlow keeps the extension. When you move or rename a note in VS Code, its dedicated attachment folder follows it. ParaFlow adds a number if the destination already exists. Shared folders stay in place.

Moving a folder in the same workspace root also updates relative attachment links in other notes.

Images appear as Markdown images. Other files appear as relative links. Undo removes the inserted Markdown and keeps the files.

## Local video and collapsible sections

Put a video tag on its own line. Use a path relative to the note and keep the video in the workspace. LivePreview and ReadingView show the player. In LivePreview, focus the player and press `F2` to edit its source.

```html
<video src="media/demo.mp4" controls></video>
```

Click a summary to expand or collapse it. Leave a blank line before and after the Markdown body to include paragraphs, links and fenced code.

```md
<details>
<summary>Build instructions</summary>

Run **Build** and open the output folder.

</details>
```

## Images and comments

<video src="../assets/videos/inline/edit-image.mp4" controls=""></video>

https://github.com/user-attachments/assets/5be62dbc-8ebd-48a1-83e5-295b76406eaf

Standalone relative images are centered by default with balanced paragraph spacing above and below. Click an image (or move the caret onto its line) in LivePreview to reveal its `![alt](path)` syntax for editing, then click another paragraph to return to the rendered image.

LivePreview shows HTML comments (`<!-- ... -->`) by default. Set `paraflow.comments.display` to `editing` to show them only while editing or selecting a comment. ReadingView hides comments.

## Settings

Search Settings for `@ext:flovst.paraflow` under **Editing and Selection** and **Tables and Content**:

| Setting | Purpose |
| --- | --- |
| `paraflow.editing.linkClickAction` | Plain click behavior on LivePreview links: `edit` (default, edit source) or `open` (navigate immediately) |
| `paraflow.images.center` | Center standalone images (on by default) |
| `paraflow.images.revealSource` | Reveal Markdown image syntax when editing the image line (on by default) |
| `paraflow.comments.display` | Use `always` (default) or `editing` to control comment visibility in LivePreview |

## Examples

Open the "Inline formatting and links" and "Images and comments" sections of the [Markdown syntax showcase](../examples/showcase.en.md) to try inline marker reveal, link navigation, and image source editing.
