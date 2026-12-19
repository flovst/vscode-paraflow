export const CODE_SYNTAX_PALETTES = [
  "theme",
  "one-light",
  "solarized",
  "light-plus",
] as const;
export type CodeSyntaxPalette = (typeof CODE_SYNTAX_PALETTES)[number];

// These foreground palettes are shared with ParaFlow and target light surfaces.
const paletteColors = {
  "one-light": {
    plain: "#383a42",
    comment: "#a0a1a7",
    keyword: "#a626a4",
    string: "#50a14f",
    constant: "#986801",
    function: "#4078f2",
    type: "#c18401",
    operator: "#0184bc",
    punctuation: "#383a42",
    property: "#e45649",
  },
  solarized: {
    plain: "#657b83",
    comment: "#93a1a1",
    keyword: "#859900",
    string: "#2aa198",
    constant: "#d33682",
    function: "#268bd2",
    type: "#b58900",
    operator: "#859900",
    punctuation: "#657b83",
    property: "#cb4b16",
  },
  "light-plus": {
    plain: "#000000",
    comment: "#008000",
    keyword: "#0000ff",
    string: "#a31515",
    constant: "#098658",
    function: "#795e26",
    type: "#267f99",
    operator: "#000000",
    punctuation: "#000000",
    property: "#001080",
  },
};

export const CODE_PALETTE_CSS_PROPERTIES = Object.fromEntries(
  Object.entries(paletteColors).map(([palette, colors]) => [
    `.paraflow-code-palette-${palette}`,
    Object.fromEntries([
      ...Object.entries(colors).map(([name, color]) => [
        `--paraflow-code-token-${name}`,
        color,
      ]),
      ["--paraflow-code-token-tag", colors.property],
      ["--paraflow-code-token-meta", colors.keyword],
    ]),
  ]),
);

export const CODE_PALETTE_CSS = Object.entries(CODE_PALETTE_CSS_PROPERTIES)
  .map(([selector, properties]) => {
    const declarations = Object.entries(properties)
      .map(([name, value]) => `${name}: ${value};`)
      .join(" ");
    return `${selector} { ${declarations} }`;
  })
  .join("\n");
