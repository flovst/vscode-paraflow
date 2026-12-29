import { mathjax } from 'mathjax-full/js/mathjax.js';
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js';
import type { LiteDocument } from 'mathjax-full/js/adaptors/lite/Document.js';
import type { LiteElement } from 'mathjax-full/js/adaptors/lite/Element.js';
import type { LiteText } from 'mathjax-full/js/adaptors/lite/Text.js';
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js';
import { HTMLMathItem } from 'mathjax-full/js/handlers/html/HTMLMathItem.js';
import { TeX } from 'mathjax-full/js/input/tex.js';
import { SVG } from 'mathjax-full/js/output/svg.js';
import { mathAliases } from '../core/markdown/mathAliases';
import 'mathjax-full/js/input/tex/unicode/UnicodeConfiguration.js';
import 'mathjax-full/js/input/tex/ams/AmsConfiguration.js';
import 'mathjax-full/js/input/tex/newcommand/NewcommandConfiguration.js';
import 'mathjax-full/js/input/tex/configmacros/ConfigMacrosConfiguration.js';
import 'mathjax-full/js/input/tex/boldsymbol/BoldsymbolConfiguration.js';
import 'mathjax-full/js/input/tex/bbox/BboxConfiguration.js';
import 'mathjax-full/js/input/tex/color/ColorConfiguration.js';
import 'mathjax-full/js/input/tex/cancel/CancelConfiguration.js';
import 'mathjax-full/js/input/tex/mhchem/MhchemConfiguration.js';
import 'mathjax-full/js/input/tex/mathtools/MathtoolsConfiguration.js';
import type { Formula, MathPreferences, MathSequence, SequenceRenderer } from '../core/markdown/mathSequence';

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);
const output = new SVG({ fontCache: 'none' });
const previousInput = new WeakMap<MathSequence, { formulas: readonly Formula[]; settings: MathPreferences }>();

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
function failure(source: string, numberBefore: number, error: unknown) {
  const literal = adaptor.node('span', { class: 'paraflow-math-error' }, [adaptor.text(source)]);
  return { source, html: adaptor.outerHTML(literal), numberBefore, error: errorText(error) };
}

// A TeX input belongs to one note revision. Preserve its definitions in source
// order, including the earlier scope of a forward reference on its second pass.
export const render: SequenceRenderer = (formulas, settings, previous) => {
  const prior = previous && previousInput.get(previous);
  if (previous && prior?.settings === settings && prior.formulas.length === formulas.length &&
      formulas.every((f, i) => f.source === prior.formulas[i].source && f.display === prior.formulas[i].display))
    return previous;
  if (!formulas.length) return { values: [], preambleError: null };
  const tex = new TeX<LiteElement, LiteText, LiteDocument>({
    packages: ['base', 'ams', 'unicode', 'newcommand', 'configmacros', 'boldsymbol', 'bbox', 'color', 'cancel', 'mhchem', 'mathtools'],
    tags: settings.numbering,
    macros: {
      ...(settings.extendedCommands ? mathAliases : {}),
      ...(!settings.references ? { label: ['', 1], ref: ['\\text{???}', 1], eqref: ['\\text{(???)}', 1] } : {}),
    },
    formatError: (_jax: unknown, error: { message: string }) => { throw Error(error.message); },
  });
  const doc = mathjax.document('', { InputJax: tex, OutputJax: output });
  const tags = tex.parseOptions.tags as typeof tex.parseOptions.tags & { allCounter: number };
  const tables: Map<string, unknown>[] = [];
  for (const key of ['new-Command', 'new-Delimiter', 'new-Environment', 'ams-declare-ops', 'mathtools-paired-delims']) {
    const table = tex.parseOptions.handlers.retrieve(key) as { map?: Map<string, unknown> } | null;
    if (table?.map) tables.push(table.map);
  }
  const colors = tex.parseOptions.packageData.get('color')?.model?.userColors;
  if (colors) tables.push(colors);
  function saveScope() {
    const scope = tables.map(table => new Map(table));
    return () => tables.forEach((table, i) => {
      table.clear();
      for (const [name, value] of scope[i]) table.set(name, value);
    });
  }
  function compile(source: string, display: boolean) {
    const item = new HTMLMathItem(source, tex, display);
    item.start.node = adaptor.body(doc.document);
    item.setMetrics(16, 8, 640, 1e6, 1);
    item.compile(doc);
    return item;
  }
  let preambleError: string | null = null;
  if (settings.documentMacros && settings.preamble) {
    const restore = saveScope();
    try { compile(settings.preamble, false); }
    catch (error) { restore(); preambleError = errorText(error); }
  }
  const items = formulas.map(({ source, display }) => {
    const numberBefore = tags.allCounter;
    const restore = source.includes('\\') ? saveScope() : undefined;
    try {
      const item = compile(source, display);
      if (!settings.documentMacros) restore?.();
      return { item, numberBefore, restore: item.inputData.recompile ? restore : undefined };
    } catch (error) {
      restore?.();
      return { numberBefore, error };
    }
  });
  const values = items.map(({ item, numberBefore, restore, error }, i) => {
    const { source } = formulas[i];
    if (!item) return failure(source, numberBefore, error);
    try {
      const data = item.inputData.recompile;
      if (data) {
        restore?.();
        item.state(data.state);
        item.inputData.recompile = data;
        item.compile(doc);
      }
      item.typeset(doc);
      const node = item.typesetRoot;
      // SVGs are independent. Repeated labels must not navigate the VS Code Webview.
      for (const link of adaptor.tags(node, 'a')) adaptor.removeAttribute(link, 'href');
      const html = adaptor.outerHTML(node);
      const old = previous?.values[i];
      if (old?.source === source && old.html === html && old.numberBefore === numberBefore) return old;
      return { source, html, numberBefore, error: null };
    } catch (error) { return failure(source, numberBefore, error); }
  });
  const sequence = { values, preambleError };
  previousInput.set(sequence, { formulas, settings });
  return sequence;
};
