# Quotes, callouts, and HTML blocks

[Documentation](../../README.md) · [中文](../zh-CN/containers.zh.md)

For container blocks such as blockquotes and Callouts, ParaFlow handles container boundaries automatically:

- Maintains `>` prefixes across lines without manual typing or cleanup
- Supports natural `Enter`, `Shift + Enter`, and `Backspace` splitting and exit shortcuts
- Preserves paragraph spacing and nested lists inside containers just like top-level body text

For HTML blocks, alongside [HTML tables](tables.en.md), ParaFlow also supports live preview and nested Markdown editing inside collapsible `<details>` and `<summary>` blocks.

## Use

#### Quotes and Callouts

**Creating a blockquote and converting to a Callout**

![Turn a blockquote into a callout](../assets/videos/quotes-and-callouts/create-quote.gif)

[Watch the video](../assets/videos/quotes-and-callouts/create-quote.mp4)

Type `> ` on an empty line to start a quote. Press `Enter` to continue, or press `Enter` or `Backspace` on an empty quote line to exit.

To turn the quote into a callout, press `Ctrl+/` to switch to source view. Insert a line such as `> [!tip]+ Sunset` above the quote and press `Ctrl+/` again.

**Editing inside containers and folding**

![Edit a nested list inside a callout, then fold and expand it](../assets/videos/quotes-and-callouts/edit-callout.gif)

[Watch the video](../assets/videos/quotes-and-callouts/edit-callout.mp4)

Callouts can contain paragraphs and nested lists. Add `+` or `-` after the type, as in `> [!note]+ Field notes`, to make a callout collapsible. Click the arrow in the title to fold or expand it. Press `Ctrl+F` and then `Enter` to jump to a match inside a folded callout.

**Callout visual styles**

![Callout style comparison](../assets/images/callout-styles.png)

The default style has a bar on the left. Choose `obsidian` for a tinted background. Both styles work in Live Preview and Reading View.

#### HTML `<details>` collapsible blocks

<video src="../assets/videos/html/details.mp4" controls=""></video>

https://github.com/user-attachments/assets/e328354b-a22e-40ea-a629-9d52786a0a82

ParaFlow renders contiguous `<details>` and `<summary>` HTML blocks with interactive folding in LivePreview. Hovering over a `<details>` block highlights its container bounds softly; click the body (or press `F2` / `Ctrl + Click` the `<summary>` header) to reveal and edit the HTML source inline, then click outside to restore the rendered widget.

## Settings

Search Settings for `@ext:flovst.paraflow` under **Editing and Selection**:

| Setting | Purpose |
| --- | --- |
| `paraflow.editing.calloutStyle` | Choose a left accent bar (`default`) or a tinted card (`obsidian`). |
| `paraflow.editing.detailsHoverBackground` | Highlight collapsible `<details>` sections on pointer hover (on by default) |

Container typography and text colors follow the active [content theme](themes.en.md).

## Examples

Open the "Quotes, Callouts, and collapsible HTML" section of the [Markdown syntax showcase](../examples/showcase.en.md) to try multi-paragraph quotes, collapsible Callouts, and `<details>` blocks.
