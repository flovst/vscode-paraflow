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

<video src="../assets/videos/quotes-and-callouts/create-quote.mp4" controls=""></video>

https://github.com/user-attachments/assets/9cef7668-1123-47f9-b341-5a07f16fc4b2

Type `> ` on an empty line to start a blockquote; press `Enter` to continue adding lines or paragraphs inside the quote, or press `Enter` / `Backspace` on an empty quote line to exit. Switch to SourceMode (`Ctrl + /`) and change the first line to a header such as `> [!note] Title`, then press `Ctrl + /` to render it as a Callout.

**Editing inside containers and folding**

<video src="../assets/videos/quotes-and-callouts/edit-callout.mp4" controls=""></video>

https://github.com/user-attachments/assets/433084b8-3219-4da4-845b-f6998cfb6f2a

Callouts can combine multiple paragraphs and nested lists. For collapsible Callouts marked with `+` or `-` (such as `> [!warning]- Title`), click the header toggle to expand or collapse the body; searching with `Ctrl + F` also expands folded Callouts automatically when a match is inside.

**Callout visual styles**

![Callout style comparison](../assets/images/callout-styles.png)

Callouts show a vertical bar on the left by default. In Settings, you can switch to a tinted card with an icon.

#### HTML `<details>` collapsible blocks

<video src="../assets/videos/html/details.mp4" controls=""></video>

https://github.com/user-attachments/assets/e328354b-a22e-40ea-a629-9d52786a0a82

ParaFlow renders contiguous `<details>` and `<summary>` HTML blocks with interactive folding in LivePreview. Hovering over a `<details>` block highlights its container bounds softly; click the body (or press `F2` / `Ctrl + Click` the `<summary>` header) to reveal and edit the HTML source inline, then click outside to restore the rendered widget.

## Settings

Search Settings for `@ext:flovst.paraflow` under **Editing and Selection**:

| Setting | Purpose |
| --- | --- |
| `paraflow.editing.calloutStyle` | Choose a left accent bar or a tinted card for callouts in Live Preview. |
| `paraflow.editing.detailsHoverBackground` | Highlight collapsible `<details>` sections on pointer hover (on by default) |

Container typography and text colors follow the active [content theme](themes.en.md).

## Examples

Open the "Quotes, Callouts, and collapsible HTML" section of the [Markdown syntax showcase](../examples/showcase.en.md) to try multi-paragraph quotes, collapsible Callouts, and `<details>` blocks.
