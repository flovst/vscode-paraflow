---
title: ParaFlow Markdown Syntax Showcase
tags:
  - paraflow
  - showcase
---

# Markdown syntax showcase

Open this file with **ParaFlow** in VS Code to try LivePreview, ReadingView (`Ctrl+E`), and SourceMode (`Ctrl+/`).

This paragraph contains enough text to wrap across multiple visual lines in a normal editor pane. Compare the tighter line height inside a wrapped paragraph with the wider paragraph spacing between separate Markdown paragraphs.

## Inline formatting and links

Plain text, **bold text**, *italic text*, ***bold italic text***, ~~strikethrough~~, and `inline code`.

Escaped characters: \*literal asterisks\*, \# a hash, \[square brackets\], and \\ a backslash.

Links: [Documentation index](../../README.md), [Jump to tables](#markdown-and-html-tables), and [ParaFlow repository](https://github.com/flovst/vscode-paraflow). By default, click a link to edit its source, or `Ctrl+Click` to open the target.

Wiki links to [[#Code blocks|code examples]] and [[showcase.zh#列表与任务|the Chinese list examples]].

## Headings and line breaks

### Level-three heading

The first line ends with an explicit `<br>` tag for an in-paragraph line break.<br>The second line still belongs to the same paragraph.

#### Level-four heading

A single blank source line acts as paragraph spacing, while consecutive blank lines preserve an editable empty paragraph below:



Body text continues after the empty paragraph.

## Lists and tasks

- First unordered list item
- Second unordered list item
  - Nested unordered item
  - Another nested item
- List item with **bold text** and `inline code`

1. First ordered list item
2. Second ordered list item
   1. Nested ordered item
   2. Second nested ordered item

- [x] Completed task
- [ ] Pending task
  - [ ] Nested subtask

## Quotes, Callouts, and collapsible HTML

> This is a standard blockquote.
>
> Quotes preserve paragraph spacing and nested lists inside the container:
>
> - First item inside a quote
> - Second item inside a quote

> [!note] ParaFlow Callout
> Paragraphs and lists inside a callout keep consistent spacing. Switch between an accent bar and a tinted card in Settings.

> [!warning]- Collapsible Callout (click to expand)
> Searching with `Ctrl+F` matches hidden text inside folded Callouts and expands the matching section automatically.

<details open>
  <summary>HTML collapsible details block (click to toggle)</summary>
  <p>Collapsible <code>&lt;details&gt;</code> blocks render nested HTML content; click the body (or press <code>F2</code> / <code>Ctrl+Click</code> the summary) to edit source.</p>
  <div><strong>Included:</strong> interactive toggle in LivePreview and soft container highlight on hover.</div>
</details>

## Code blocks

```typescript
interface EditorStats {
  characters: number;
  words: number;
  lines: number;
  minutes: number;
}

const sample: EditorStats = { characters: 620, words: 185, lines: 128, minutes: 2 };
```

~~~mermaid
flowchart LR
  A[Draft] --> B[Review] --> C[Publish]
~~~

## Markdown and HTML tables

| Display mode | Shortcut | Primary use |
| :--- | :---: | ---: |
| LivePreview | `Ctrl+/` or `Ctrl+E` | Structured live Markdown editing |
| ReadingView | `Ctrl+E` | Read-only browsing, copying, and full-source search |
| SourceMode | `Ctrl+/` | Full Markdown source editing with line numbers |

<table>
  <thead>
    <tr>
      <th>Category</th>
      <th>Feature</th>
      <th>Notes</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td rowspan="2">HTML tables</td>
      <td>Merged cells</td>
      <td>Merge, split, and align cells vertically</td>
    </tr>
    <tr>
      <td>Native history</td>
      <td>Undo any table edit with Ctrl+Z</td>
    </tr>
  </tbody>
</table>

## Math

Inline math: $e^{i\pi} + 1 = 0$, and the Gaussian integral $\int_{-\infty}^{+\infty} e^{-x^2}\,\mathrm{d}x = \sqrt{\pi}$.

$$
\operatorname{Attention}(Q, K, V) = \operatorname{softmax}\!\left(\frac{QK^{\top}}{\sqrt{d_k}}\right)V
$$

## Images and comments

![ParaFlow showcase banner](../assets/images/showcase-banner.svg)

<!-- This HTML comment is hidden in ReadingView, and shown while editing (or always) in LivePreview. -->

Click the centered image above in LivePreview to reveal and edit its Markdown syntax.
