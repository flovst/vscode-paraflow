import { acceptCompletion, autocompletion, completionKeymap, pickedCompletion, type CompletionSource } from '@codemirror/autocomplete';
import { syntaxTree, ensureSyntaxTree } from '@codemirror/language';
import { Prec } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { listMarkdownHeadings } from '../../core/editor/links/fragments';
import type { WikiSearch } from './core-types';

export function wikiCompletion(search: WikiSearch) {
  const source: CompletionSource = async ctx => {
    const { state, pos } = ctx;
    if (state.readOnly || !state.selection.main.empty || state.selection.ranges.length !== 1) return null;
    const match = ctx.matchBefore(/\[\[[^\[\]|\n]*$/);
    if (!match || /[!\\]/.test(state.sliceDoc(Math.max(0, match.from - 1), match.from))) return null;
    const tree = syntaxTree(state);
    for (let node = tree.resolveInner(match.from, 1); node; node = node.parent!) {
      if (/^(?:FencedCode|CodeBlock|InlineCode|MathInline|MathBlock|HTMLBlock|Image|URL|HTMLTag|Frontmatter)$/.test(node.name)) return null;
    }
    const query = match.text.slice(2);
    const items = query.startsWith('#')
      ? listMarkdownHeadings(state.doc, ensureSyntaxTree(state, state.doc.length, 25) ?? tree)
        .filter(h => !/[[\]|\n]/.test(h.label) && h.label.toLowerCase().includes(query.slice(1).toLowerCase()))
        .slice(0, 60).map(h => ({ label: h.label, path: '', target: '#' + h.label }))
      : await search(query);
    if (ctx.aborted || !items.length) return null;
    return {
      from: match.from + 2, to: pos, filter: false,
      options: items.map(item => ({
        label: item.label, detail: item.path, type: query.includes('#') ? 'property' : 'file',
        apply(view, completion, from, to) {
          if (view.state.readOnly || view.composing) return;
          const tail = view.state.sliceDoc(to, view.state.doc.lineAt(to).to);
          const prior = /^[^\[\]#|]*((?:#[^|\[\]]*)?(?:\|[^\[\]]*)?)\]\]/.exec(tail);
          const suffix = prior?.[1] ?? '';
          const kept = query.includes('#') ? suffix.replace(/^#[^|]*/, '') : suffix;
          const insert = item.target + kept + ']]';
          view.dispatch({
            changes: { from, to: to + (prior?.[0].length ?? (tail.startsWith(']') ? 1 : 0)), insert },
            selection: { anchor: from + insert.length }, userEvent: 'input.complete',
            annotations: pickedCompletion.of(completion), scrollIntoView: true,
          });
        },
      })),
    };
  };
  return [
    autocompletion({ override: [source], defaultKeymap: false, interactionDelay: 0, tooltipClass: () => 'paraflow-wiki-completions' }),
    Prec.highest(keymap.of([...completionKeymap, { key: 'Tab', run: acceptCompletion }])),
  ];
}
