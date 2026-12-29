# Content themes and typography

[Documentation](../../README.md) · [中文](../zh-CN/themes.zh.md)

ParaFlow lets you either follow VS Code's active workbench colors or switch among five bundled offline Typora-style content themes. Theme changes apply live across LivePreview, ReadingView, and SourceMode without reloading the window or losing your caret and selection.

## Use

Open a note in ParaFlow, then run **ParaFlow: Choose Content Theme** from the Command Palette or the editor’s **…** menu. On the **ParaFlow Themes** page, click a theme card to apply it. Switch back to your note to see the result.

- **VS Code** (`vscode`, default): follows your active VS Code Light, Dark, or High Contrast workbench theme.
- **GitHub** (`github`): documentation styling suited for technical notes and everyday writing.
- **Newsprint** (`newsprint`): warm serif newspaper typography designed for long-form reading and drafting.
- **Night** (`night`): low-glare dark content theme.
- **Pixyll** (`pixyll`): generous whitespace and bold heading hierarchy inspired by modern editorial layouts.
- **Whitey** (`whitey`): centered top-level headings and compact body rhythm in a minimal layout.

Use **Color scheme** on the same page to follow VS Code or select a light or dark palette for GitHub, Newsprint, Pixyll and Whitey. Night stays dark. Selection highlights follow the document palette. Use **Theme color** to change the accent or **Reset theme color** to restore the theme default.

The extension includes all five themes, their web fonts and the KaTeX math fonts for offline use.

## Import a theme

In **ParaFlow Themes**, choose **Import ZIP…**. Preview the sample, then choose **Apply**. Select a built-in card to switch back. For a collection, use the dropdown to preview each theme. **Export ZIP…** saves the entire original package, including its other themes, fonts and images.

Use a ZIP with a single CSS file or a ParaFlow package with `theme.json`, `theme.css` and optional `overrides.css`. Keep resources in the package and refer to them by relative path, such as `url(assets/body.woff2)`. The importer accepts up to 2,000 entries and 64 MiB. It maps document colors, fonts and headings to the editor and Reading View.

## CSS snippets

In a trusted workspace, **Open folder** in ParaFlow Themes shows `.vscode/paraflow/snippets` for the current note’s workspace folder. Add a `.css` file, choose **Refresh** and enable it. Save the file to apply your edits. Each folder remembers its own choices. Enabled files load in name order.

```css
:root { --paraflow-accent: #397864; }
h2 { letter-spacing: .02em; }
```

## Typography overrides

![ParaFlow native Settings UI](../assets/images/paraflow-settings.png)

On top of any selected theme, you can customize individual typography properties in VS Code Settings (`@ext:flovst.paraflow`) under **Appearance**—leave a field empty (or reset it via the gear icon) to inherit the theme's built-in value:

| Setting | Purpose |
| --- | --- |
| `paraflow.theme` | Content theme: `vscode`, `github`, `newsprint`, `night`, `pixyll`, `whitey`, or `custom` |
| `paraflow.appearance.colorScheme` | Follow VS Code (`auto`), or choose `light` or `dark` |
| `paraflow.appearance.editorZoom` | Use the slider in ParaFlow Themes or enter an integer from 80 to 120 in Settings. All three views use this percentage. The default is 100% and the workbench keeps its size. |
| `paraflow.appearance.fontFamily` | Custom body font-family list; leave empty for the theme font |
| `paraflow.appearance.fontSize` | Body font size in pixels (`10`–`48`); leave empty for the theme default |
| `paraflow.appearance.fontWeight` | Body font weight (`100`–`900`); leave empty for the theme default |
| `paraflow.appearance.contentWidth` | Maximum body column width in pixels (`280`–`2400`); leave empty for the theme default |
| `paraflow.appearance.lineHeight` | Body line-height multiplier (`1`–`3`); leave empty for the theme default |
| `paraflow.appearance.accentColor` | Custom `#RRGGBB` accent color for links and highlights; leave empty for theme colors |

Typography updates apply immediately to open tabs; if an IME composition session is in progress, updates wait until the active composition commits so candidate selection is never interrupted.

## Examples

Open the [Markdown syntax showcase](../examples/showcase.en.md) and cycle through `GitHub`, `Newsprint`, `Pixyll`, `Whitey`, and `Night` to compare headings, tables, code blocks, equations, and paragraph spacing across themes.
