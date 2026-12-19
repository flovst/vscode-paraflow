import { cssLanguage } from "@codemirror/lang-css";

const SELECTORS = [
  "html",
  ":root",
  "body",
  "#write",
  "a",
  "#write a",
  "code",
  "pre",
  ".md-fences",
  "pre.md-fences",
  "#write .md-fences",
  "ul",
  "#write ul",
  ".md-meta-block",
  "pre.md-meta-block",
] as const;
type Selector = (typeof SELECTORS)[number];

const DOCUMENT_SELECTORS = ["html", ":root", "body", "#write"] as const;
const VAR = /^var\(\s*(--[\w-]+)\s*(?:,\s*(.+))?\)$/s;
const NUMBER = /^[0-9]*\.?[0-9]+$/;
const LENGTH = /^([0-9]*\.?[0-9]+)(px|em|rem|%)?$/i;

function length(
  value: string,
  fontSize: number,
  rootFontSize: number,
): number | undefined {
  const match = LENGTH.exec(value);
  if (!match) return undefined;
  const number = Number(match[1]);
  if (match[2] === undefined && number !== 0) return undefined;
  switch (match[2]?.toLowerCase()) {
    case "em":
      return number * fontSize;
    case "rem":
      return number * rootFontSize;
    case "%":
      return (number * fontSize) / 100;
    default:
      return number;
  }
}

function color(value: string): string | undefined {
  if (/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(value)) return value;
  if (value.toLowerCase() === "white") return "#ffffff";
  if (value.toLowerCase() === "black") return "#000000";
  const rgb = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i.exec(
    value,
  );
  const channels = rgb?.slice(1).map(Number);
  if (channels?.every((channel) => channel <= 255))
    return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
  return undefined;
}

export function readTyporaAppearance(source: string): Record<string, unknown> {
  const rules = new Map<
    Selector,
    Map<string, { value: string; important: boolean }>
  >();
  for (const rule of cssLanguage.parser
    .parse(source)
    .topNode.getChildren("RuleSet")) {
    const block = rule.getChild("Block");
    if (!block) continue;
    for (
      let child = rule.firstChild;
      child && child.from < block.from;
      child = child.nextSibling
    ) {
      const selectorText = source
        .slice(child.from, child.to)
        .replace(/\s+/g, " ")
        .trim();
      const selector = SELECTORS.find(
        (candidate) => selectorText === candidate,
      );
      if (!selector) continue;
      const properties = rules.get(selector) ?? new Map();
      rules.set(selector, properties);
      for (const declaration of block.getChildren("Declaration")) {
        const name =
          declaration.getChild("PropertyName") ??
          declaration.getChild("VariableName");
        if (!name) continue;
        const property = source.slice(name.from, name.to);
        const key = property.startsWith("--")
          ? property
          : property.toLowerCase();
        const important = declaration.getChild("Important");
        if (properties.get(key)?.important && !important) continue;
        const colon = declaration.getChild(":");
        if (!colon) continue;
        const value = source
          .slice(colon.to, important?.from ?? declaration.to)
          .trim();
        properties.set(key, { value, important: !!important });
      }
    }
  }

  function pick(
    selectors: readonly Selector[],
    properties: readonly string[],
  ): string | undefined {
    for (const selector of [...selectors].reverse()) {
      for (const property of properties) {
        const value = rules.get(selector)?.get(property)?.value;
        if (value !== undefined) return value;
      }
    }
    return undefined;
  }

  function resolve(value = "", seen = new Set<string>()): string {
    const reference = VAR.exec(value);
    if (!reference) return value;
    const [, key, fallback] = reference;
    if (seen.has(key)) return "";
    seen.add(key);
    return (
      resolve(pick(DOCUMENT_SELECTORS, [key]), seen) || resolve(fallback, seen)
    );
  }

  function get(
    selectors: readonly Selector[],
    ...properties: string[]
  ): string {
    return resolve(pick(selectors, properties));
  }

  const rootSize = length(get(["html", ":root"], "font-size"), 16, 16);
  const rootFontSize = rootSize || 16;
  const bodySize = length(
    get(["body"], "font-size"),
    rootFontSize,
    rootFontSize,
  );
  const writeSize = length(
    get(["#write"], "font-size"),
    bodySize || rootFontSize,
    rootFontSize,
  );
  const importedSize = writeSize || bodySize || rootSize;
  const fontSize = importedSize || 16;
  const lineHeight = get(DOCUMENT_SELECTORS, "line-height");
  const width = get(["#write"], "max-width", "width");
  const fontWeight = get(DOCUMENT_SELECTORS, "font-weight").toLowerCase();
  const metadataPadding = get(
    [".md-meta-block", "pre.md-meta-block"],
    "padding",
  );
  return {
    fontFamily: get(DOCUMENT_SELECTORS, "font-family") || undefined,
    codeFontFamily:
      get(
        ["code", "pre", ".md-fences", "pre.md-fences", "#write .md-fences"],
        "font-family",
      ) || undefined,
    fontSize: importedSize,
    fontWeight:
      fontWeight === "normal"
        ? 400
        : fontWeight === "bold"
          ? 700
          : NUMBER.test(fontWeight)
            ? Number(fontWeight)
            : undefined,
    width: width.endsWith("%")
      ? undefined
      : length(width, fontSize, rootFontSize),
    lineHeight: NUMBER.test(lineHeight)
      ? Number(lineHeight)
      : (length(lineHeight, fontSize, rootFontSize) || 0) / fontSize ||
        undefined,
    foreground: color(
      get(DOCUMENT_SELECTORS, "color") ||
        get(DOCUMENT_SELECTORS, "--text-color"),
    ),
    background: color(
      get(DOCUMENT_SELECTORS, "background-color", "background") ||
        get(DOCUMENT_SELECTORS, "--bg-color"),
    ),
    accentColor: color(
      get(["a", "#write a"], "color") ||
        get(DOCUMENT_SELECTORS, "--link-color"),
    ),
    marker: get(["ul", "#write ul"], "list-style-type") || undefined,
    metadataPadding: metadataPadding.endsWith("%")
      ? undefined
      : length(metadataPadding, fontSize, rootFontSize),
  };
}
