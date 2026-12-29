import katex from "katex";
import { mathFailure, renderMath, type EquationRow, type MathMacros } from "./mathRenderer";

export type SequenceRenderer = (formulas: readonly Formula[], settings: MathPreferences, previous?: MathSequence) => MathSequence;
export interface MathPreferences {
  readonly renderer?: SequenceRenderer;
  readonly extendedCommands: boolean;
  readonly documentMacros: boolean;
  readonly numbering: "none" | "ams" | "all";
  readonly references: boolean;
  readonly preamble: string;
}

export const defaultMathPreferences: MathPreferences = {
  extendedCommands: true,
  documentMacros: true,
  numbering: "ams",
  references: false,
  preamble: "",
};

export interface Formula {
  readonly source: string;
  readonly display: boolean;
}

interface Output {
  readonly source: string;
  readonly html: string;
  readonly numberBefore: number;
  readonly error: string | null;
}

export interface MathSequence {
  readonly values: readonly Output[];
  readonly preambleError: string | null;
}

// KaTeX exposes unexpanded macro arguments in stack order. Let the parser
// decide when a command actually executes (including comments and macros).
function argument(expander: object) {
  const { tokens, start } = (expander as {
    consumeArg(): { tokens: { text: string }[]; start: { loc?: { start: number } } };
  }).consumeArg();
  return { value: tokens.reverse().map(token => token.text).join("").trim(), at: start.loc?.start ?? 0 };
}

// KaTeX already understands the other aliases. Keep uncommon Unicode glyphs
// in text mode so the browser can fall back to an installed font.
const extensions: MathMacros = {
  "\\O": "\\emptyset", "\\Q": "\\mathbb{Q}", "\\C": "\\mathbb{C}", "\\H": "\\mathbb{H}",
  "\\and": "\\land", "\\or": "\\lor", "\\part": "\\partial", "\\ang": "\\angle",
  "\\vline": "\\smash{\\large\\lvert}", "\\hAar": "\\Leftrightarrow",
  "\\coppa": "\\text{ϙ}", "\\Coppa": "\\text{Ϙ}", "\\varcoppa": "\\text{ϙ}",
  "\\koppa": "\\text{ϟ}", "\\Koppa": "\\text{Ϟ}", "\\sampi": "\\text{ϡ}",
  "\\Sampi": "\\text{Ϡ}", "\\stigma": "\\text{ϛ}", "\\varstigma": "\\text{ϛ}",
  "\\Stigma": "\\text{Ϛ}", "\\Digamma": "\\text{Ϝ}",
  "\\euro": "\\text{€}", "\\geneuro": "\\text{€}", "\\geneuronarrow": "\\text{€}",
  "\\geneurowide": "\\text{€}", "\\officialeuro": "\\text{€}",
  "\\textvisiblespace": "\\text{␣}",
  "\\pagecolor": (expander: object) => { argument(expander); return ""; },
  "\\dashint": "\\unicodeInt{x2A0D}", "\\ddashint": "\\unicodeInt{x2A0E}",
  "\\ointctrclockwise": "\\unicodeInt{x2233}", "\\varointclockwise": "\\unicodeInt{x2232}",
  "\\unicodeInt": (expander: object) => {
    const { value } = argument(expander);
    const code = /^(?:x[\da-f]+|\d+)$/i.test(value) ? Number(value.replace(/^x/i, "0x")) : NaN;
    if (!(code >= 0x80 && code <= 0x10ffff) || (code >= 0xd800 && code <= 0xdfff))
      throw new katex.ParseError("Invalid Unicode integral");
    return "\\mathop{" + String.fromCodePoint(code) + "}\\nolimits";
  },
};

// KaTeX defers checking #n until expansion, where an out-of-range #n can
// throw a TypeError instead of a ParseError. Reject it before publishing.
function validateDefinition(name: string, macro: MathMacros[string]) {
  if (typeof macro !== "object" || !("tokens" in macro)) return;
  const { numArgs, tokens } = macro as { numArgs: number; tokens: { text: string }[] };
  if (numArgs > 9) throw new katex.ParseError("Too many parameters in " + name);
  for (let i = tokens.length - 1; i >= 0; i--) {
    if (tokens[i].text !== "#") continue;
    const param = tokens[--i]?.text;
    if (param !== "#" && !(/^[1-9]$/.test(param) && Number(param) <= numArgs))
      throw new katex.ParseError("Invalid parameter in " + name);
  }
}

function preambleMacros(source: string): MathMacros {
  const macros: MathMacros = {};
  if (!source.trim()) return macros;
  const parser = katex as typeof katex & {
    __parse(source: string, options: object): unknown[];
  };
  const nodes = parser.__parse(source, {
    trust: false, strict: "ignore", globalGroup: true, macros,
  });
  if (nodes.length || "\\@eqnsw" in macros || source.includes("\0"))
    throw new Error("Expected KaTeX macro definitions only.");
  for (const [name, macro] of Object.entries(macros)) validateDefinition(name, macro);
  return macros;
}

export function validatePreamble(source: string): string | null {
  try {
    preambleMacros(source);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

// Row breaks inside a matrix, split or aligned environment belong to the
// containing equation. KaTeX supplies the actual tag (including suppressed
// rows), so this scan only maps executed labels onto the corresponding row.
function equationBreaks(source: string): number[] {
  const breaks: number[] = [];
  const environments: string[] = [];
  for (const match of source.matchAll(/%[^\n]*|\\(?:begin|end)\s*\{(\w+\*?)\}|\\(?:cr\b|.)/g)) {
    if (match[1]) {
      if (match[0].startsWith("\\begin")) environments.push(match[1]);
      else environments.pop();
    } else if ((match[0] === "\\\\" || match[0] === "\\cr") &&
        /^(?:align(?:at)?|gather)\*?$/.test(environments.at(-1) ?? "")) {
      breaks.push(match.index!);
    }
  }
  return breaks;
}

type Labels = Map<string, string>;

interface Step {
  readonly after: MathMacros;
  readonly html: string;
  readonly error: string | null;
  readonly automaticSlots: number;
  readonly labels: ReadonlyMap<string, EquationRow>;
  readonly uses: ReadonlyMap<string, string | undefined>;
}

function referenceText(tag: string, parentheses: boolean) {
  // A manual tag is already typeset text. Never evaluate that text as TeX.
  const safe = tag.replace(/[\\{}$&#%_^~]/g, c => "\\char" + c.charCodeAt(0) + "{}");
  return "\\text{" + (parentheses ? "(" + safe + ")" : safe) + "}";
}

function evaluate(
  item: Formula, before: MathMacros, options: MathPreferences, targets: Labels,
): Step {
  const labels = new Map<string, EquationRow>();
  const uses = new Map<string, string | undefined>();
  const definitions = new Map<string, number>();
  const rows: EquationRow[] = [];
  const macros: MathMacros = { ...before };
  const reference = (parentheses: boolean) => (expander: object) => {
    const { value } = argument(expander);
    const tag = targets.get(value);
    if (options.references) uses.set(value, tag);
    return referenceText(tag ?? "???", parentheses);
  };
  macros["\\label"] = (expander: object) => {
    const { value, at } = argument(expander);
    if (options.references) {
      if (!value || definitions.has(value)) throw new katex.ParseError("Invalid or duplicate equation label");
      definitions.set(value, at);
    }
    return "";
  };
  macros["\\ref"] = reference(false);
  macros["\\eqref"] = reference(true);
  const rendered = renderMath(item.source, item.display, {
    macros, rows, numbering: options.numbering, documentMacros: options.documentMacros,
  });
  // KaTeX may have already written a definition when it reports a later
  // syntax error. Commit only successful parses, never the active scratch map.
  if (rendered.error) return { ...rendered, automaticSlots: 0, after: before, labels, uses };
  const breaks = rows.length > 1 && definitions.size ? equationBreaks(item.source) : [];
  let row = 0;
  for (const [name, at] of [...definitions].sort((a, b) => a[1] - b[1])) {
    while (row < breaks.length && breaks[row] < at) row++;
    labels.set(name, rows[row] ?? null);
  }
  let after = before;
  if (options.documentMacros) {
    delete macros["\\df@tag"];
    delete macros["\\@eqnsw"];
    const local = ["\\label", "\\ref", "\\eqref"];
    for (const key of Object.keys(macros)) {
      if (local.includes(key) || macros[key] === before[key]) continue;
      validateDefinition(key, macros[key]);
      // A \let alias must use the next formula's label table, not retain
      // a callback closing over this render's reference targets.
      const alias = local.find(name => macros[name] === macros[key]);
      if (alias) macros[key] = alias;
      after = macros;
    }
    for (const name of local) delete macros[name];
  }
  return { ...rendered, after, labels, uses };
}

function renderStep(item: Formula, before: MathMacros, options: MathPreferences, targets: Labels): Step {
  try {
    return evaluate(item, before, options, targets);
  } catch (error) {
    // Isolate exceptions raised while expanding a macro to this expression.
    const message = error instanceof katex.ParseError ? error.rawMessage :
      error instanceof Error ? error.message : String(error);
    return {
      ...mathFailure(item.source, item.display, message),
      after: before, labels: new Map(), uses: new Map(),
    };
  }
}

type Cache = Map<MathMacros, Map<string, Step>>;

interface SequenceState {
  readonly preferences: MathPreferences;
  readonly formulas: readonly Formula[];
  readonly initial: MathMacros;
  readonly cache: Cache;
  readonly targets: Labels;
}

const states = new WeakMap<MathSequence, SequenceState>();

function sameReferences(step: Step, targets: Labels) {
  for (const [key, tag] of step.uses) if (tag !== targets.get(key)) return false;
  return true;
}

/** Inputs must be in Markdown source order. Previous results belong to this
 * document only. A macro edit changes the identity of downstream inputs,
 * whereas a prose edit or shifted automatic number reuses the rendered HTML. */
export function renderMathSequence(
  expressions: readonly Formula[],
  preferences: MathPreferences = defaultMathPreferences,
  previous?: MathSequence,
): MathSequence {
  if (preferences.renderer) return preferences.renderer(expressions, preferences, previous);
  const prior = previous && states.get(previous);
  const settings = prior?.preferences;
  const old = settings && preferences.extendedCommands === settings.extendedCommands &&
    preferences.documentMacros === settings.documentMacros && preferences.numbering === settings.numbering &&
    preferences.references === settings.references && preferences.preamble === settings.preamble ? prior : undefined;
  if (old && previous && old.formulas.length === expressions.length &&
      expressions.every((f, i) => old.formulas[i].source === f.source && old.formulas[i].display === f.display))
    return previous;

  let initial = old?.initial;
  let preambleError = old ? previous!.preambleError : null;
  if (!initial) {
    initial = preferences.extendedCommands ? { ...extensions } : {};
    try {
      Object.assign(initial, preambleMacros(preferences.preamble));
    } catch (error) {
      preambleError = error instanceof Error ? error.message : String(error);
    }
  }
  const cache: Cache = new Map();
  const targets: Labels = new Map();
  const known = old?.targets ?? new Map();
  const declared = new Set<string>();
  const pending: { index: number; before: MathMacros; key: string; step: Step }[] = [];
  let macros = initial;
  let total = 0;
  const values: Output[] = expressions.map((item, index) => {
    const before = macros;
    const key = (item.display ? "1" : "0") + item.source;
    let bodies = cache.get(before);
    if (!bodies) cache.set(before, (bodies = new Map()));
    const step = bodies.get(key) ?? old?.cache.get(before)?.get(key) ??
      renderStep(item, before, preferences, known);
    bodies.set(key, step);
    const numberBefore = total;
    for (const name of step.labels.keys()) {
      if (declared.has(name)) {
        const { html, error } = mathFailure(item.source, item.display, "Duplicate equation label");
        return { source: item.source, error, numberBefore, html };
      }
    }
    for (const [name, tag] of step.labels) {
      declared.add(name);
      if (tag !== null) targets.set(name, typeof tag === "number" ? String(total + tag) : tag);
    }
    if (!step.error) {
      macros = step.after;
      total += step.automaticSlots;
      if (step.uses.size) pending.push({ index, before, key, step });
    }
    return { source: item.source, html: step.html, error: step.error, numberBefore };
  });
  // Only references whose resolved text changed need a second conversion.
  for (const { index, before, key, step } of pending) {
    if (sameReferences(step, targets)) continue;
    const bodies = cache.get(before)!;
    let updated = bodies.get(key)!;
    if (updated === step) {
      updated = renderStep(expressions[index], before, preferences, targets);
      bodies.set(key, updated);
    }
    values[index] = { ...values[index], html: updated.html, error: updated.error };
  }
  // MathWidget.eq uses identity. Preserve unaffected widgets even when a
  // different formula changed and forced a new sequence.
  if (old && previous) values.forEach((value, index) => {
    const priorValue = previous.values[index];
    if (priorValue && priorValue.source === value.source && priorValue.html === value.html &&
        priorValue.numberBefore === value.numberBefore && priorValue.error === value.error)
      values[index] = priorValue;
  });
  const result = { values, preambleError };
  states.set(result, { preferences, formulas: expressions, initial, cache, targets });
  return result;
}
