import katex, { type KatexOptions } from "katex";
import "katex/contrib/mhchem";

// This narrow output-tree contract is pinned to KaTeX 0.16.47 by the corpus.
type KatexMarkup = {
  classes?: string[];
  text?: string;
  children?: KatexMarkup[];
  toMarkup(): string;
};

type KatexHtml = KatexMarkup & { height: number; depth: number };
type KatexMathml = KatexMarkup & {
  setAttribute(name: string, value: string): void;
};
type KatexGroup = { type: string; mode: string };
type KatexBuildOptions = { phantom: boolean; sizeMultiplier: number };
type TexSize = { number: number; unit: string };

type BoxBorder = { width: TexSize; style: string; color: string };
type BoxGroup = KatexGroup & {
  body: KatexGroup;
  padding?: TexSize;
  background?: string;
  border?: BoxBorder;
};

const katexInternals = katex as typeof katex & {
  __renderToDomTree(source: string, options: KatexOptions): KatexMarkup;
  __defineFunction(definition: {
    type: string;
    names: string[];
    props: { numArgs: number; numOptionalArgs: number; argTypes: string[] };
    handler(
      context: { parser: { mode: string }; token: object },
      args: [KatexGroup],
      optional: [{ string: string } | null],
    ): BoxGroup;
    htmlBuilder(group: BoxGroup, options: KatexBuildOptions): KatexHtml;
    mathmlBuilder(group: BoxGroup, options: KatexBuildOptions): KatexMathml;
  }): void;
  __buildHtmlGroup(group: KatexGroup, options: KatexBuildOptions): KatexHtml;
  __buildMathmlGroup(
    group: KatexGroup,
    options: KatexBuildOptions,
  ): KatexMathml;
  __makeSpan(
    classes: string[],
    children: KatexHtml[],
    options: KatexBuildOptions,
    style?: Record<string, string | undefined>,
  ): KatexHtml;
  __makeVList(
    params: {
      positionType: "individualShift";
      children: { type: "elem"; elem: KatexHtml; shift: number }[];
    },
    options: KatexBuildOptions,
  ): KatexHtml;
  __calculateSize(size: TexSize, options: KatexBuildOptions): number;
  __MathNode: new (type: string, children: KatexMathml[]) => KatexMathml;
};

const cssLength =
  "(?:0|(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:em|ex|px|pt|pc|in|cm|mm))";
const cssColor = "(?:[a-z]+|#[a-f0-9]{3,4}|#[a-f0-9]{6}|#[a-f0-9]{8})";
const bboxPadding = new RegExp("^" + cssLength + "$", "i");
const bboxBackground = new RegExp("^" + cssColor + "$", "i");
const bboxBorder = new RegExp(
  "^border\\s*:\\s*(" +
    cssLength +
    ")\\s+(solid|dotted|dashed|double)\\s+(" +
    cssColor +
    ")$",
  "i",
);

function texSize(text: string): TexSize {
  const [, magnitude, unit] = /^([\d.]+)([a-z]+)?$/i.exec(text)!;
  return { number: Number(magnitude), unit: unit?.toLowerCase() ?? "em" };
}

function em(value: number): string {
  return Number(value.toFixed(4)) + "em";
}

const pxPerCssUnit: Record<string, number> = {
  px: 1,
  pt: 96 / 72,
  pc: 16,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
};

function boxLength(
  size: TexSize | undefined,
  options: KatexBuildOptions,
): number {
  if (!size) return 0;
  const px = pxPerCssUnit[size.unit];
  // Match MathJax's 16px reference em for CSS absolute lengths.
  return px === undefined
    ? katexInternals.__calculateSize(size, options)
    : (size.number * px) / (16 * options.sizeMultiplier);
}

// Reserve space during layout, before parent blocks measure the TeX group.
katexInternals.__defineFunction({
  type: "paraflowBbox",
  names: ["\\bbox"],
  props: { numArgs: 1, numOptionalArgs: 1, argTypes: ["raw", "original"] },
  handler({ parser, token }, [body], [optional]) {
    const group: BoxGroup = { type: "paraflowBbox", mode: parser.mode, body };
    const options = optional?.string.trim();
    for (const entry of options ? options.split(",") : []) {
      const option = entry.trim();
      const border = bboxBorder.exec(option);
      if (border && !group.border) {
        group.border = {
          width: texSize(border[1]),
          style: border[2],
          color: border[3],
        };
      } else if (bboxPadding.test(option) && !group.padding) {
        group.padding = texSize(option);
      } else if (bboxBackground.test(option) && !group.background) {
        group.background = option;
      } else {
        throw new katex.ParseError(
          "Unsupported \\bbox option: " + option,
          token,
        );
      }
    }
    return group;
  },
  htmlBuilder(group, options) {
    const body = katexInternals.__buildHtmlGroup(group.body, options);
    const padding = boxLength(group.padding, options);
    const borderWidth = boxLength(group.border?.width, options);
    const inset = padding + borderWidth;
    const content = katexInternals.__makeSpan(
      ["paraflow-math-bbox-content"],
      [body],
      options,
      { paddingInline: em(inset) },
    );
    const frameHeight = body.height + body.depth + 2 * inset;
    const frame = katexInternals.__makeSpan(
      ["stretchy", "paraflow-math-bbox-frame"],
      [],
      options,
      {
        height: em(frameHeight),
        boxSizing: "border-box",
        ...(group.background &&
          !options.phantom && { backgroundColor: group.background }),
        ...(group.border && {
          border: [
            em(borderWidth),
            group.border.style,
            options.phantom ? "transparent" : group.border.color,
          ].join(" "),
        }),
      },
    );
    frame.height = frameHeight;
    // The frame follows TeX glyph metrics in the vlist. A padded inline box
    // would also include the browser's line box and can cross the fraction bar.
    const layers = katexInternals.__makeVList(
      {
        positionType: "individualShift",
        children: [
          { type: "elem", elem: frame, shift: body.depth + inset },
          { type: "elem", elem: content, shift: 0 },
        ],
      },
      options,
    );
    return katexInternals.__makeSpan(
      ["mord", "paraflow-math-bbox"],
      [layers],
      options,
    );
  },
  mathmlBuilder(group, options) {
    const body = katexInternals.__buildMathmlGroup(group.body, options);
    const padding = boxLength(group.padding, options);
    const box = new katexInternals.__MathNode("mpadded", [body]);
    box.setAttribute("width", "+" + em(2 * padding));
    box.setAttribute("height", "+" + em(padding));
    box.setAttribute("depth", "+" + em(padding));
    box.setAttribute("lspace", em(padding));
    if (group.background) box.setAttribute("mathbackground", group.background);
    if (group.border) {
      const width = em(boxLength(group.border.width, options));
      box.setAttribute(
        "style",
        "border:" + [width, group.border.style, group.border.color].join(" "),
      );
    }
    return box;
  },
});

const renderTree = katexInternals.__renderToDomTree;

function nodesWithClass(node: KatexMarkup, name: string): KatexMarkup[] {
  return [
    ...(node.classes?.includes(name) ? [node] : []),
    ...(node.children ?? []).flatMap((child) => nodesWithClass(child, name)),
  ];
}

export type EquationRow = number | string | null;
export type MathMacros = NonNullable<KatexOptions["macros"]>;
interface RenderContext {
  macros: MathMacros;
  numbering: "ams" | "all" | "none";
  rows: EquationRow[];
  documentMacros: boolean;
}

function tagText(node: KatexMarkup): string {
  return node.text ?? node.children?.map(tagText).join("") ?? "";
}

// Use the same counter classes as KaTeX's AMS rows. Changing an earlier
// equation then only changes the containing element's CSS counter-reset.
function numberDisplay(tree: KatexMarkup) {
  const [mathml, html] = tree.children![0].children!;
  const semantics = mathml.children![0].children![0];
  const body = semantics.children![0];
  semantics.children![0] = {
    toMarkup: () => '<mtable width="100%"><mtr><mtd width="50%"></mtd><mtd>' +
      body.toMarkup() + '</mtd><mtd width="50%"></mtd><mtd class="mml-eqn-num"></mtd></mtr></mtable>',
  };
  html.children!.push({
    toMarkup: () => '<span class="tag"><span class="eqn-num"></span></span>',
  });
}

function automaticSlots(tree: KatexMarkup, context?: RenderContext): number {
  const slots = nodesWithClass(tree, "mml-eqn-num");
  const tags = nodesWithClass(tree, "tag");
  const rows = tags.flatMap((tag) => {
    // Array tags have a vlist row for every equation, including suppressed rows.
    if (!tag.children?.[0].classes?.includes("vlist-t")) {
      context?.rows.push(tagText(tag).replace(/^\((.*)\)$/, "$1"));
      return [];
    }
    return tag.children[0].children![0].children![0].children!.map(
      (row) => row.children![1],
    );
  });
  let count = 0;
  for (const row of rows) {
    if (row.classes?.includes("eqn-num")) {
      context?.rows.push(context.numbering === "none" ? null : ++count);
    } else {
      context?.rows.push(tagText(row).replace(/^\((.*)\)$/, "$1") || null);
    }
  }
  const numberedRows = rows.filter(
    (row) => row.classes?.includes("eqn-num") || row.children!.length > 0,
  );
  if (slots.length !== numberedRows.length) {
    throw new Error("KaTeX equation tag output structure changed");
  }
  // KaTeX shares the same empty MathML tag node between all array rows.
  // Replace only explicit-tag occurrences, never mutate that shared node.
  const automatic = numberedRows.map((row) => {
    if (!row.classes!.includes("eqn-num")) return false;
    if (context?.numbering !== "none") return true;
    row.classes = [];
    return false;
  });
  let slotIndex = 0;
  function correctMathml(node: KatexMarkup): void {
    node.children = node.children?.map((child) => {
      if (child.classes?.includes("mml-eqn-num")) {
        if (!automatic[slotIndex++]) {
          return { classes: [], children: [], toMarkup: () => "<mtd></mtd>" };
        }
      }
      correctMathml(child);
      return child;
    });
  }
  if (automatic.includes(false)) correctMathml(tree);
  return automatic.filter(Boolean).length;
}

function escapeText(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function renderError(
  source: string,
  options: KatexOptions,
  error: InstanceType<typeof katex.ParseError>,
): { html: string; error: string; automaticSlots: number } {
  const title = escapeText(error.message).replaceAll('"', "&quot;");
  // KaTeX can render undefined commands in errorColor while typesetting the
  // surrounding formula. Malformed groups instead use a literal TeX preview.
  const recovered = error.rawMessage.startsWith("Undefined control sequence:")
    ? renderTree(source, {
        ...options,
        macros: {},
        throwOnError: false,
        errorColor: "var(--paraflow-math-error-color, #b00020)",
      })
    : null;
  const classes = `paraflow-math-error${options.displayMode ? " katex-display" : ""}`;
  const attrs = `class="${classes}" title="${title}"`;
  if (recovered && !recovered.classes?.includes("katex-error")) {
    const slots = automaticSlots(recovered);
    const formula = options.displayMode ? recovered.children![0] : recovered;
    return {
      html: `<span ${attrs}>${formula.toMarkup()}</span>`,
      error: error.message,
      automaticSlots: slots,
    };
  }
  const start = error.length > 0 ? error.position : 0;
  const end = error.length > 0 ? start + error.length : source.length;
  return {
    html: `<span ${attrs}><span class="paraflow-math-error-source">${escapeText(source.slice(0, start))}<span class="paraflow-math-error-token">${escapeText(source.slice(start, end))}</span>${escapeText(source.slice(end))}</span></span>`,
    error: error.message,
    automaticSlots: 0,
  };
}

export function renderMath(
  source: string,
  display: boolean,
  context?: RenderContext,
): { html: string; error: string | null; automaticSlots: number } {
  const options: KatexOptions = {
    displayMode: display,
    trust: false,
    strict: "ignore",
    throwOnError: true,
    macros: context?.macros ?? {},
    globalGroup: context?.documentMacros,
  };
  try {
    const tree = renderTree(source, options);
    let slots = automaticSlots(tree, context);
    if (display && context?.numbering === "all" && !context.rows.length &&
        !context.macros["\\@eqnsw"] &&
        !/\\begin\s*\{(?:align(?:at)?|equation|gather)\*\}/.test(source)) {
      numberDisplay(tree);
      context.rows.push(1);
      slots = 1;
    }
    return {
      html: tree.toMarkup(),
      error: null,
      automaticSlots: slots,
    };
  } catch (error) {
    if (!(error instanceof katex.ParseError)) throw error;
    return renderError(source, options, error);
  }
}

/** An invalid definition or label still shows the original, editable TeX. */
export function mathFailure(source: string, display: boolean, message: string) {
  return renderError(source, { displayMode: display, trust: false }, new katex.ParseError(message));
}
