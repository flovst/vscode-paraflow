type DocumentPalette = {
  colors?: readonly [foreground: string, background: string];
  quote: readonly [color: string, rail: string, width: string];
  accent: string;
  code: readonly [background: string, border: string, size: string];
  inlineCode: string;
  table: readonly [border: string, header: string, alternate: string];
};

type DocumentTheme = DocumentPalette & {
  dark?: true;
  font?: string;
  headingFont?: string;
  codeFont?: string;
  size?: number;
  width: string;
  lineHeight: string;
  headings: readonly string[];
  headingWeights?: readonly number[];
  headingLines?: readonly string[];
  headingRules?: readonly number[];
  headingCenter?: readonly number[];
  italicQuote?: true;
};

const serif = '"Times New Roman", serif';
export const CODE_FONT_FAMILY =
  '"Cascadia Mono", Consolas, Menlo, Monaco, "Microsoft YaHei UI", "PingFang SC", "Noto Sans CJK SC", ui-monospace, monospace';

const vnote = {
  font: '"YaHei Consolas Hybrid", "Noto Sans", "Helvetica Neue", "Segoe UI", "Microsoft YaHei", sans-serif',
  size: 16,
  width: "860px",
  lineHeight: "1.5",
  headings: ["2em", "1.5em", "1.25em", "1.125em", "1em", ".875em"],
  headingRules: [1, 2],
} as const;

const classicBorder =
  "color-mix(in srgb, var(--paraflow-foreground) 18%, var(--paraflow-background))";
const classicSurface =
  "color-mix(in srgb, var(--paraflow-foreground) 5%, var(--paraflow-background))";

export const DOCUMENT_THEMES = {
  github: {
    colors: ["#333333", "#ffffff"],
    font: '"ParaFlow Open Sans", "Open Sans", "Clear Sans", "Helvetica Neue", Helvetica, Arial, "Segoe UI Emoji", sans-serif',
    codeFont:
      'Menlo, Monaco, Consolas, "Courier New", "Microsoft YaHei UI", "PingFang SC", "Noto Sans CJK SC", monospace',
    size: 16,
    width: "800px",
    lineHeight: "1.6",
    headings: ["2.25em", "1.75em", "1.5em", "1.25em", "1em", "1em"],
    headingLines: ["1.2", "1.225", "1.43"],
    headingRules: [1, 2],
    quote: ["#777777", "#dfe2e5", "4px"],
    accent: "#4183c4",
    code: ["#f8f8f8", "#e7eaed", ".9em"],
    inlineCode: "#f3f4f4",
    table: ["#dfe2e5", "#f8f8f8", "#f8f8f8"],
  },
  newsprint: {
    colors: ["#1f0909", "#f3f2ee"],
    font: '"ParaFlow PT Serif", "PT Serif", ' + serif,
    size: 16,
    width: "40em",
    lineHeight: "1.5",
    headings: ["1.875em", "1.3125em", "1.3125em", "1.125em", "1em", "1em"],
    headingWeights: [400, 700, 400, 700, 700, 700],
    headingLines: ["1.3", "1.15", "1.15"],
    headingRules: [1],
    quote: ["#656565", "#bababa", "5px"],
    italicQuote: true,
    accent: "#065588",
    code: ["#dadada", "#c5c5c5", ".875em"],
    inlineCode: "#e5e2dc",
    table: ["#b7b7b7", "#dadada", "#e8e7e7"],
  },
  night: {
    colors: ["#b8bfc6", "#363b40"],
    dark: true,
    font: '"Helvetica Neue", Helvetica, Arial, sans-serif',
    headingFont: '"Lucida Grande", Corbel, Arial, sans-serif',
    size: 16,
    width: "914px",
    lineHeight: "1.625",
    headings: ["2.5em", "1.63em", "1.17em", "1.12em", ".97em", ".93em"],
    headingWeights: [400, 700, 700, 400, 700, 400],
    headingLines: ["1.1", "1.15", "1.28", "1.22", "1.28", "1.08"],
    quote: ["#9da2a6", "#474d54", "2px"],
    accent: "#e0e0e0",
    code: ["#303336", "#50565d", ".875em"],
    inlineCode: "#303336",
    table: ["#51565a", "#303336", "#393f44"],
  },
  pixyll: {
    colors: ["#333333", "#ffffff"],
    font: '"ParaFlow Merriweather", Merriweather, Georgia, ' + serif,
    headingFont: '"ParaFlow Lato", Lato, Arial, sans-serif',
    codeFont:
      'Menlo, Monaco, "Courier New", "Microsoft YaHei UI", "PingFang SC", "Noto Sans CJK SC", monospace',
    size: 18,
    width: "914px",
    lineHeight: "1.3333",
    headings: ["1.7778em", "1.3333em", "1.1111em", "1em", "1em", "1em"],
    headingWeights: [900, 900, 900, 900, 900, 900],
    quote: ["#555555", "#7a7a7a", "5px"],
    italicQuote: true,
    accent: "#463f5c",
    code: ["#ffffff", "#7a7a7a", ".8889em"],
    inlineCode: "#f5f5f5",
    table: ["#dddddd", "#f5f5f5", "#ffffff"],
  },
  whitey: {
    colors: ["#333333", "#fefefe"],
    font: '"ParaFlow Vollkorn", Vollkorn, Palatino, ' + serif,
    size: 19,
    width: "960px",
    lineHeight: "1.53",
    headings: ["3em", "1.5em", "1.17em", "1em", ".83em", ".67em"],
    headingWeights: [400, 400, 400, 700, 700, 700],
    headingCenter: [2, 3],
    quote: ["#555555", "#dddddd", "1px"],
    accent: "#2484c1",
    code: ["#ffffff", "#dddddd", ".9em"],
    inlineCode: "#f5f5f5",
    table: ["#dddddd", "#ffffff", "#fefefe"],
  },
  "paraflow-classic": {
    width: "800px",
    lineHeight: "1.6",
    headings: ["2.25em", "1.75em", "1.5em", "1.25em", "1em", "1em"],
    headingRules: [1, 2],
    quote: [
      "color-mix(in srgb, currentColor 62%, transparent)",
      classicBorder,
      "4px",
    ],
    accent: "LinkText",
    code: [classicSurface, classicBorder, ".9em"],
    inlineCode: classicSurface,
    table: [classicBorder, classicSurface, classicSurface],
  },
  "vnote-pure": {
    ...vnote,
    colors: ["#222222", "#ffffff"],
    quote: ["#666666", "#7a7a7a", "4px"],
    accent: "#0099ff",
    code: ["#e0e0e0", "#cccccc", ".875em"],
    inlineCode: "#e0e0e0",
    table: ["#cccccc", "#ffffff", "#ffffff"],
  },
  "vnote-solarized-dark": {
    ...vnote,
    dark: true,
    colors: ["#ccd1d8", "#002b36"],
    quote: ["#abb2bf", "#abb2bf", "4px"],
    accent: "#6dbfb8",
    code: ["#073642", "#4c5562", ".875em"],
    inlineCode: "#073642",
    table: ["#4c5562", "#073642", "#002b36"],
  },
  "vnote-solarized-light": {
    ...vnote,
    colors: ["#455a64", "#eee8d5"],
    quote: ["#62666e", "#abb2bf", "4px"],
    accent: "#1e716b",
    code: ["#fdf6e3", "#4c5562", ".875em"],
    inlineCode: "#fdf6e3",
    table: ["#4c5562", "#fdf6e3", "#eee8d5"],
  },
  "vnote-vue-dark": {
    ...vnote,
    width: "1100px",
    dark: true,
    colors: ["#e3e3e3", "#242424"],
    quote: ["#abb2bf", "#abb2bf", "4px"],
    accent: "#a5aaff",
    code: ["#2d323b", "#545454", ".875em"],
    inlineCode: "#2d323b",
    table: ["rgba(84, 84, 84, .65)", "#2f2f2f", "#1a1a1a"],
  },
  "vnote-vue-light": {
    ...vnote,
    width: "1100px",
    colors: ["#34495e", "#ffffff"],
    quote: ["#666666", "#7a7a7a", "4px"],
    accent: "#006fba",
    code: ["#e0e0e0", "#cccccc", ".875em"],
    inlineCode: "#f8f8f8",
    table: ["#cccccc", "#f2f2f2", "#f8f8f8"],
  },
} as const satisfies Readonly<Record<string, DocumentTheme>>;

export type DocumentThemeId = keyof typeof DOCUMENT_THEMES;

const darkPalettes: Partial<Record<DocumentThemeId, DocumentPalette>> = {
  github: {
    colors: ["#dadada", "#1c1c1c"],
    quote: ["#b3b3b3", "#333333", "4px"],
    accent: "#58a6ff",
    code: ["#282828", "#333333", ".9em"],
    inlineCode: "#282828",
    table: ["#333333", "#282828", "#161616"],
  },
  newsprint: {
    colors: ["#e4dfd5", "#282623"],
    quote: ["#c2b9aa", "#756b5c", "5px"],
    accent: "#dfbd83",
    code: ["#35312c", "#645c50", ".875em"],
    inlineCode: "#35312c",
    table: ["#514b42", "#35312c", "#221f1b"],
  },
  pixyll: {
    colors: ["#dedede", "#1c1c1c"],
    quote: ["#c2c2c2", "#686868", "5px"],
    accent: "#c2b4df",
    code: ["#242424", "#686868", ".8889em"],
    inlineCode: "#242424",
    table: ["#686868", "#242424", "#1c1c1c"],
  },
  whitey: {
    colors: ["#dddddd", "#202020"],
    quote: ["#dddddd", "#555555", "1px"],
    accent: "#80b5dd",
    code: ["#292929", "#555555", ".9em"],
    inlineCode: "#292929",
    table: ["#555555", "#292929", "#202020"],
  },
};

export function documentTheme(id: string): DocumentTheme | undefined {
  return Object.hasOwn(DOCUMENT_THEMES, id)
    ? DOCUMENT_THEMES[id as DocumentThemeId]
    : undefined;
}

const pairedThemes: Partial<Record<DocumentThemeId, DocumentThemeId>> = {
  "vnote-solarized-dark": "vnote-solarized-light",
  "vnote-solarized-light": "vnote-solarized-dark",
  "vnote-vue-dark": "vnote-vue-light",
  "vnote-vue-light": "vnote-vue-dark",
};

export function documentThemePalette(
  id: string,
  dark: boolean,
): DocumentPalette | undefined {
  const theme = documentTheme(id);
  if (!theme) return undefined;
  if (!theme.colors || dark === Boolean(theme.dark)) return theme;
  const pair = pairedThemes[id as DocumentThemeId];
  if (pair) return DOCUMENT_THEMES[pair];
  return dark ? darkPalettes[id as DocumentThemeId] : undefined;
}

export function documentThemeColors(
  id: string,
  dark: boolean,
): DocumentPalette["colors"] {
  return documentThemePalette(id, dark)?.colors;
}

export function documentThemeAccent(
  id: string,
  dark: boolean,
): string | undefined {
  return documentThemePalette(id, dark)?.accent;
}

function headingRules(scope: string, theme: DocumentTheme): string {
  return theme.headings
    .map((size, index) => {
      const level = index + 1;
      const border = theme.headingRules?.includes(level)
        ? "border-bottom: 1px solid var(--paraflow-heading-border, var(--paraflow-table-border));"
        : "";
      const alignment = theme.headingCenter?.includes(level)
        ? "text-align: center;"
        : "";
      return `
        ${scope} .cm-line.paraflow-heading-${level}, ${scope} article h${level} {
          font-size: calc(${size} * var(--paraflow-heading-scale, 1));
          font-family: var(--paraflow-custom-font-family, ${theme.headingFont ?? "var(--paraflow-font-family)"});
          font-weight: ${theme.headingWeights?.[index] ?? 700};
          line-height: ${theme.headingLines?.[index] ?? "1.4"};
          ${border}
          ${alignment}
        }
      `;
    })
    .join("\n");
}

function paletteRules(palette: DocumentPalette): string {
  const [quoteColor, quoteRail] = palette.quote;
  const [tableBorder, tableHeader, tableAlternate] = palette.table;
  const [codeBackground, codeBorder] = palette.code;
  return `
    --paraflow-code-background: ${codeBackground};
    --paraflow-code-border: ${codeBorder};
    --paraflow-inline-code-background: ${palette.inlineCode};
    --paraflow-source-link: var(--paraflow-accent, ${palette.accent});
    --paraflow-table-border: ${tableBorder};
    --paraflow-table-header: ${tableHeader};
    --paraflow-table-alternate: ${tableAlternate};
    --paraflow-quote-color: ${quoteColor};
    --paraflow-quote-rail: ${quoteRail};
    --paraflow-quote-opacity: 1;
  `;
}

export const DOCUMENT_THEME_CSS =
  Object.entries(DOCUMENT_THEMES)
    .map(([id, theme]: [string, DocumentTheme]) => {
      const scope = `:root[data-paraflow-theme="${id}"]`;
      const palettes = ["light", "dark"]
        .map((scheme) => {
          const palette = documentThemePalette(id, scheme === "dark");
          return palette
            ? `${scope}[data-paraflow-color-scheme="${scheme}"] { ${paletteRules(palette)} }`
            : "";
        })
        .join("\n");
      return `
      ${scope} {
        --paraflow-document-line-height: ${theme.lineHeight};
        --paraflow-document-width: ${theme.width};
        --paraflow-code-font: ${theme.codeFont ?? CODE_FONT_FAMILY};
        --paraflow-code-size: ${theme.code[2]};
        --paraflow-quote-width: ${theme.quote[2]};
      }
      ${palettes}
      ${headingRules(scope, theme)}
      ${scope} :is(.paraflow-live-link, .paraflow-live-wiki, article a) { color: var(--paraflow-source-link); }
      ${scope} :is(.paraflow-live-inline-code, article code:not(pre code)) {
        background: var(--paraflow-inline-code-background, color-mix(in srgb, currentColor 8%, transparent));
        border-radius: 3px;
      }
      ${scope} article blockquote {
        color: var(--paraflow-quote-color, inherit);
        border-inline-start-color: var(--paraflow-quote-rail, color-mix(in srgb, currentColor 25%, transparent));
        --paraflow-quote-border: var(--paraflow-quote-width);
        ${theme.italicQuote ? "font-style: italic;" : ""}
      }
    `;
    })
    .join("\n") +
  `
    :root:is([data-paraflow-theme="github"], [data-paraflow-theme="newsprint"], [data-paraflow-theme="pixyll"], [data-paraflow-theme="whitey"]) {
      --paraflow-code-token-comment: #687787;
      --paraflow-code-token-keyword: #a626a4;
      --paraflow-code-token-string: #508020;
      --paraflow-code-token-constant: #986801;
      --paraflow-code-token-function: #356eae;
      --paraflow-code-token-property: #806615;
      --paraflow-code-token-meta: var(--paraflow-code-token-keyword);
      --paraflow-source-heading: var(--paraflow-foreground);
    }
    :root[data-paraflow-theme="night"][data-paraflow-color-scheme="dark"] {
      --paraflow-code-token-comment: #b3b3b3;
      --paraflow-code-token-keyword: #ff7b72;
      --paraflow-code-token-string: #a5d6ff;
      --paraflow-code-token-constant: #79c0ff;
      --paraflow-code-token-function: #d2a8ff;
      --paraflow-code-token-property: #79c0ff;
      --paraflow-code-token-meta: var(--paraflow-code-token-keyword);
      --paraflow-source-heading: #dedede;
    }
    :root[data-paraflow-theme="github"] {
      --paraflow-block-code-font: ${CODE_FONT_FAMILY};
      --paraflow-code-token-constant: #7a3eff;
      --paraflow-code-token-type: #356eae;
      --paraflow-code-token-operator: #d82346;
      --paraflow-code-token-punctuation: #4d4d4d;
      --paraflow-heading-border: #eeeeee;
      --paraflow-list-row-padding: .25em;
      --paraflow-block-gap: .8em;
      --paraflow-body-paragraph-gap: .8em;
      --paraflow-heading-gap: 1em;
      --paraflow-code-block-gap: .9375em;
      --paraflow-table-after-gap: 1.2em;
      --paraflow-table-cell-padding: 6px 13px;
      --paraflow-table-cell-vertical-align: middle;
    }
    :root[data-paraflow-theme="github"] :is(article h6, .cm-line.paraflow-heading-6) {
      color: var(--paraflow-quote-color);
    }
    :root[data-paraflow-theme="paraflow-classic"] {
      --paraflow-list-row-padding: .3em;
      --paraflow-block-gap: .8em;
      --paraflow-body-paragraph-gap: .8em;
    }
    :root[data-paraflow-theme="paraflow-classic"][data-paraflow-color-scheme="light"] {
      --paraflow-code-background: #f8f8f8;
      --paraflow-code-border: #e6e6e6;
      --paraflow-inline-code-background: #f8f8f8;
      --paraflow-table-border: #e6e6e6;
      --paraflow-table-header: #f8f8f8;
      --paraflow-table-alternate: #f8f8f8;
      --paraflow-heading-border: #eeeeee;
    }
    :root:is([data-paraflow-theme="github"], [data-paraflow-theme="newsprint"], [data-paraflow-theme="pixyll"], [data-paraflow-theme="whitey"])[data-paraflow-color-scheme="dark"] {
      --paraflow-code-token-comment: #a0a9b3;
      --paraflow-code-token-keyword: #ff7b72;
      --paraflow-code-token-string: #a5d6ff;
      --paraflow-code-token-constant: #79c0ff;
      --paraflow-code-token-function: #d2a8ff;
      --paraflow-code-token-property: #79c0ff;
      --paraflow-code-token-type: #79c0ff;
      --paraflow-code-token-operator: #ff7b72;
      --paraflow-code-token-punctuation: #b3b3b3;
      --paraflow-heading-border: var(--paraflow-table-border);
    }
    @media (min-width: 1400px) {
      :root[data-paraflow-theme="github"] { --paraflow-document-width: 964px; }
    }
    @media (min-width: 1800px) {
      :root[data-paraflow-theme="github"] { --paraflow-document-width: 1140px; }
    }
    :root[data-paraflow-theme="whitey"] :is(article, .cm-content[data-paraflow-editor-mode="live"]) {
      text-align: justify;
    }
    :root[data-paraflow-theme="whitey"] :is(article h3, .cm-line.paraflow-heading-3) {
      font-style: italic;
    }
    :root[data-paraflow-theme="night"] :is(article h1, article h2, .cm-line.paraflow-heading-1, .cm-line.paraflow-heading-2) {
      letter-spacing: -.035em;
    }
    :root[data-paraflow-theme="night"][data-paraflow-color-scheme="dark"] :is(article h1, article h2, .cm-line.paraflow-heading-1, .cm-line.paraflow-heading-2) {
      color: #dedede;
    }
  `;
