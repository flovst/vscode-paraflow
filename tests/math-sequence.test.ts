import { test } from "node:test";
import assert from "node:assert/strict";
import {
  defaultMathPreferences, renderMathSequence, validatePreamble,
} from "../core/markdown/mathSequence";

const inline = (source: string) => ({ source, display: false });
const block = (source: string) => ({ source, display: true });
const references = { ...defaultMathPreferences, references: true };

test("extended commands supplement the bundled renderer and can be disabled", () => {
  const samples = [inline("\\Q\\subset\\R"), inline("\\unicodeInt{x222B}"), inline("\\pagecolor{red}x")];
  const { values } = renderMathSequence(samples);
  assert.deepEqual(values.map(v => v.error), [null, null, null]);
  assert.match(values[0].html, /mathvariant="double-struck">Q/);
  assert.match(values[1].html, /∫/);
  assert.match(values[2].html, /<mi>x<\/mi>/);
  const disabled = renderMathSequence(samples, { ...references, extendedCommands: false });
  assert.match(disabled.values[0].error!, /Undefined control sequence/);
  assert.equal(renderMathSequence([inline("\\ce{H2O}"), inline("\\bbox[red]{a}")])
    .values.every(v => v.error === null), true);
});

test("only valid definitions form a preamble and document macros never escape their note", () => {
  const preamble = "% custom\n\\newcommand{\\vct}[1]{\\mathbf{#1}}";
  assert.equal(validatePreamble(preamble), null);
  assert.ok(validatePreamble("x + y"));
  assert.ok(validatePreamble("\\newcommand{\\vct}[1]{"));
  assert.ok(validatePreamble("\\newcommand{\\vct}[1]{#2}"));
  const formulas = [
    inline("\\vct{x}"),
    inline("\\renewcommand{\\vct}[1]{\\mathbb{#1}}"),
    inline("\\vct{x}"),
  ];
  const sequence = renderMathSequence(formulas, { ...references, preamble });
  assert.equal(sequence.preambleError, null);
  assert.match(sequence.values[0].html, /mathvariant="bold">x/);
  assert.match(sequence.values[2].html, /mathvariant="double-struck">x/);
  assert.strictEqual(renderMathSequence([...formulas], { ...references, preamble }, sequence), sequence);
  const isolated = renderMathSequence(formulas, { ...references, preamble, documentMacros: false }, sequence);
  assert.match(isolated.values[2].html, /mathvariant="bold">x/);
  assert.ok(renderMathSequence([formulas[0]]).values[0].error);
  const broken = renderMathSequence([formulas[0], inline("y")], { ...references, preamble: preamble + "y" });
  assert.ok(broken.preambleError);
  assert.ok(broken.values[0].error);
  assert.equal(broken.values[1].error, null);
});

test("editing or removing a macro invalidates unchanged consumers and failed definitions roll back", () => {
  const expressions = [
    inline("\\newcommand{\\vct}[1]{\\mathbf{#1}}"),
    inline("\\vct{x}"),
    block("\\renewcommand{\\vct}[1]{\\mathsf{#1}}\\frac{"),
    inline("\\vct{x}"),
  ];
  const first = renderMathSequence(expressions);
  assert.match(first.values[1].html, /mathvariant="bold">x/);
  assert.ok(first.values[2].error);
  assert.equal(first.values[3].html, first.values[1].html);
  const second = renderMathSequence([
    inline("\\newcommand{\\vct}[1]{\\mathbb{#1}}"), ...expressions.slice(1),
  ], defaultMathPreferences, first);
  assert.match(second.values[3].html, /mathvariant="double-struck">x/);
  const removed = renderMathSequence(expressions.slice(1), defaultMathPreferences, second);
  assert.ok(removed.values[0].error);
  assert.ok(removed.values[2].error);
});

test("KaTeX supplies AMS row numbering, manual tags, suppression and nested line breaks", () => {
  const formulas = [
    inline("\\eqref{one}"),
    block("\\begin{align}x&=1\\label{one}\\\\y&=2\\notag\\\\t&=u\\tag{A}\\label{manual}\\\\z&=\\begin{matrix}3\\\\4\\end{matrix}\\label{two}\\end{align}"),
    inline("\\ref{manual}"), inline("\\eqref{two}"),
  ];
  const ams = renderMathSequence(formulas, references);
  assert.deepEqual(ams.values.map(v => v.error), [null, null, null, null]);
  assert.match(ams.values[0].html, /<mtext>\(1\)<\/mtext>/);
  assert.match(ams.values[2].html, /<mtext>A<\/mtext>/);
  assert.match(ams.values[3].html, /<mtext>\(2\)<\/mtext>/);
  assert.equal(ams.values[3].numberBefore, 2);
  const none = renderMathSequence(formulas, { ...references, numbering: "none" }, ams);
  assert.equal(none.values[3].numberBefore, 0);
  assert.doesNotMatch(none.values[1].html, /eqn-num/);
  assert.match(none.values[2].html, /<mtext>A<\/mtext>/);
  assert.match(none.values[3].html, /<mtext>\(\?\?\?\)<\/mtext>/);
});

test("all mode numbers plain displays, updates references in both directions and preserves the source", () => {
  const options = { ...references, numbering: "all" as const };
  const source = "x^2\\label{norm}";
  const formulas = [
    inline("\\eqref{norm}"), block(source), block("z\\nonumber"),
    block("\\begin{equation*}w\\end{equation*}"), inline("\\ref{norm}"),
  ];
  const seq = renderMathSequence(formulas, options);
  assert.deepEqual(seq.values.map(v => v.numberBefore), [0, 0, 1, 1, 1]);
  assert.equal(seq.values[1].source, source);
  assert.match(seq.values[0].html, /<mtext>\(1\)<\/mtext>/);
  assert.match(seq.values[1].html, /class="eqn-num"/);
  const shifted = renderMathSequence([block("z"), ...formulas], options, seq);
  assert.match(shifted.values[1].html, /<mtext>\(2\)<\/mtext>/);
  assert.match(shifted.values[5].html, /<mtext>2<\/mtext>/);
  const missing = renderMathSequence([formulas[0], formulas[4]], options, shifted);
  assert.match(missing.values[0].html, /<mtext>\(\?\?\?\)<\/mtext>/);
  const restored = renderMathSequence(formulas, options, missing);
  assert.deepEqual(restored.values, seq.values);
});

test("a duplicate or malformed label does not replace the original or consume a number", () => {
  const seq = renderMathSequence([
    block("x\\tag{A}\\label{m}"),
    block("\\newcommand{\\oops}{z}y\\label{m}"),
    inline("\\oops"),
    block("x\\label{broken}\\frac{"),
    inline("\\eqref{m}"),
    inline("\\ref{broken}"),
  ], { ...references, numbering: "all" });
  assert.ok(seq.values[1].error);
  assert.ok(seq.values[2].error);
  assert.ok(seq.values[3].error);
  assert.match(seq.values[4].html, /<mtext>\(A\)<\/mtext>/);
  assert.match(seq.values[5].html, /<mtext>\?\?\?<\/mtext>/);
  assert.equal(seq.values[5].numberBefore, 0);
});

test("changing a manual tag updates reused references without replacing unrelated widgets", () => {
  const formulas = [
    inline("\\let\\lookup\\ref"),
    inline("\\lookup{m}"),
    inline("x"),
    inline("\\lookup{m}"),
    block("z\\tag{A}\\label{m}"),
  ];
  const first = renderMathSequence(formulas, references);
  assert.match(first.values[1].html, /<mtext>A<\/mtext>/);
  const changed = renderMathSequence([
    ...formulas.slice(0, -1), block("z\\tag{B}\\label{m}"),
  ], references, first);
  assert.strictEqual(first.values[2], changed.values[2]);
  for (const i of [1, 3]) assert.match(changed.values[i].html, /<mtext>B<\/mtext>/);
  const disabled = renderMathSequence(formulas, defaultMathPreferences, first);
  assert.match(disabled.values[1].html, /<mtext>\?\?\?<\/mtext>/);
});

test("comments and unexpanded definitions cannot create labels, and tag text stays literal", () => {
  const values = renderMathSequence([
    block("x % \\label{ignored}"),
    inline("\\newcommand{\\late}{\\label{ignored}}"),
    inline("\\ref{ignored}"),
    block("x\\tag{A\\&B}\\label{amp}"),
    inline("\\ref{amp}"),
  ], references).values;
  assert.deepEqual(values.map(v => v.error), [null, null, null, null, null]);
  assert.match(values[2].html, /<mtext>\?\?\?<\/mtext>/);
  assert.match(values[4].html, /A&amp;/);
});

test("bad macro arguments remain local to the formula that defined them", () => {
  const values = renderMathSequence([
    inline("\\newcommand{\\vct}[1]{#2}"),
    inline("\\vct{x}"),
    inline("x"),
  ]).values;
  assert.match(values[0].error!, /Invalid parameter/);
  assert.match(values[0].html, /#2/);
  assert.match(values[1].error!, /Undefined control sequence/);
  assert.equal(values[2].error, null);
});
