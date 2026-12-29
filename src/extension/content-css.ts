import type { List, CssNode } from 'css-tree';
import { tokenize, tokenTypes } from 'css-tree/tokenizer';
import parse from 'css-tree/parser';
import generate from 'css-tree/generator';
import walk from 'css-tree/walker';
import { ident } from 'css-tree/utils';

// Map document-level Typora and ParaFlow declarations to tokens shared by all views.
// Keep layout rules inside the editor, away from host controls and recovery prompts.
const tokens: Record<string, string> = {
  color: 'foreground', '--text-color': 'foreground', '--text-normal': 'foreground',
  background: 'background', 'background-color': 'background', '--bg-color': 'background',
  '--background-primary': 'background', '--primary-color': 'accent', '--interactive-accent': 'accent',
  '--paraflow-content-color': 'foreground', '--paraflow-content-background': 'background',
  '--paraflow-content-font': 'font-family', '--paraflow-content-font-size': 'font-size',
  '--paraflow-content-line-height': 'document-line-height', '--paraflow-content-width': 'document-width',
  '--paraflow-link-color': 'accent',
  'font-family': 'font-family', 'font-size': 'font-size', 'font-weight': 'font-weight',
  'line-height': 'document-line-height', 'max-width': 'document-width',
};
const selectors: Record<string, string> = {
  p: '.cm-line:not([class*="paraflow-heading-"])', a: ':is(.paraflow-live-link,.paraflow-live-wiki)',
  blockquote: '.paraflow-blockquote', strong: '.cm-strong', em: '.cm-em',
};

function target(selector: string, snippet: boolean) {
  let root = ':root';
  const packaged = /\[data-paraflow-theme[=\]]/.test(selector);
  let s = selector.replace(/^(?:html|:root|body)?(?:\[data-paraflow-theme[^\]]*\])?(?:\.(?:theme-|vscode-)(dark|light)|\[data-paraflow-color-scheme=["']?(light|dark)["']?\])?/,
    (_all, color, scheme) => {
      const mode = color || scheme;
      if (mode) {
        const attribute = '[data-paraflow-color-scheme="' + mode + '"]';
        // The native theme leaves the document palette unset and uses the workbench's body class.
        const host = mode === 'dark' ? '.vscode-dark,.vscode-high-contrast' : '.vscode-light,.vscode-high-contrast-light';
        root += snippet ? ':is(' + attribute + ',:not([data-paraflow-color-scheme]):has(> body:is(' + host + ')))' : attribute;
      }
      return '';
    }).trim();
  s = s.replace(/^(?:body\b|#write\b|#editor\b)\s*/, '')
    .replace(/^\.markdown-reading-view\b/, '.paraflow-reading')
    .replace(/^\.markdown-source-view(?:\.mod-cm6)?(?:\.is-live-preview)?/, '.cm-editor')
    .replace(/\.markdown-preview-sizer\b/, 'article')
    .replace(/\.(?:HyperMD-header-|paraflow-heading-line--h)([1-6])\b/g, '.paraflow-heading-$1');
  // Packaged ParaFlow themes declare document variables on both Obsidian view containers.
  if (packaged && (s === '.paraflow-reading' || /^\.cm-editor(?::not\(:is\(\.cm-table-widget \*\)\))?$/.test(s))) s = '';
  if (!s) return { root, scope: root + ' #editor :is(article,.cm-content)' };
  if (/^[+~]/.test(s)) throw Error('Unexpected selector: ' + selector);
  const scopes = [root + ' #editor ' + s];
  const element = s.match(/^([a-z][\w-]*)(?=[ :>.\[]|$)/);
  if (element) {
    const name = element[1];
    const alt = /^h[1-6]$/.test(name) ? '.cm-line.paraflow-heading-' + name[1] : selectors[name];
    if (alt) scopes.push(root + ' #editor ' + alt + s.slice(name.length));
  }
  return { root: '', scope: scopes.join(',') };
}

// The CSS parser recovers at EOF. A half-written file should leave the last good style in place.
function checkSyntax(source: string) {
  const { LeftCurlyBracket, LeftSquareBracket, LeftParenthesis, RightCurlyBracket, RightSquareBracket, RightParenthesis } = tokenTypes;
  const stack: number[] = [];
  tokenize(source, type => {
    if (type === LeftCurlyBracket) stack.push(RightCurlyBracket);
    if (type === LeftSquareBracket) stack.push(RightSquareBracket);
    if (type === LeftParenthesis || type === tokenTypes.Function) stack.push(RightParenthesis);
    if (type === tokenTypes.BadString || type === tokenTypes.BadUrl) throw Error('Invalid CSS string or URL.');
    if ((type === RightCurlyBracket || type === RightSquareBracket || type === RightParenthesis) && stack.pop() !== type)
      throw Error('Mismatched CSS delimiter.');
  });
  if (stack.length) throw Error('Unclosed CSS delimiter.');
}

export function contentCSS(source: string, resource?: (name: string) => string) {
  checkSyntax(source);
  const tree = parse(source, { parseCustomProperty: true, onParseError(error) { throw error; } });
  walk(tree, node => {
    if (node.type === 'Url') {
      if (!resource) throw Error('External resources are not available in CSS snippets.');
      node.value = resource(node.value);
    }
    if (node.type === 'Atrule' && !['media','supports','font-face','charset','layer'].includes(node.name.toLowerCase()))
      throw Error('Unsupported CSS rule: @' + node.name);
    if (node.type === 'Raw' || node.type === 'Function' &&
      /^(?:url|src|(?:-webkit-)?image-set|image|paint|expression)$/i.test(ident.decode(node.name)))
      throw Error('Unsupported CSS value: ' + generate(node).slice(0, 60));
  });

  function rules(list: List<CssNode>): string {
    return list.toArray().map(node => {
      if (node.type === 'Atrule') {
        const name = node.name.toLowerCase();
        if (name === 'charset') return '';
        if (name === 'font-face') return generate(node);
        if (!node.block) return '';
        return '@' + name + ' ' + (node.prelude ? generate(node.prelude) : '') + '{' + rules(node.block.children) + '}';
      }
      if (node.type !== 'Rule' || node.prelude.type !== 'SelectorList') return '';
      const targets = node.prelude.children.toArray().map(selector => target(generate(selector), !resource));
      const roots = [...new Set(targets.map(t => t.root).filter(Boolean))];
      if (!targets.length) return '';
      const vars: string[] = [], local: string[] = [];
      for (const property of node.block.children.toArray()) {
        if (property.type !== 'Declaration') throw Error('Nested CSS rules are unsupported.');
        const key = property.property;
        if (roots.length && (key.startsWith('--') || Object.hasOwn(tokens, key))) {
          // Built-in palettes use inline defaults. Explicit workspace snippets take precedence.
          const priority = !resource && !property.important ? '!important' : '';
          if (key.startsWith('--') && !key.startsWith('--vscode-')) vars.push(generate(property) + priority);
          if (Object.hasOwn(tokens, key))
            vars.push('--paraflow-' + tokens[key] + ':' + generate(property.value) + (resource ? '' : '!important'));
        } else local.push(generate(property));
      }
      const style = (keys: string[], values: string[]) => values.length && keys.length ? keys.join(',') + '{' + values.join(';') + '}' : '';
      return style(roots, vars) + style(targets.filter(t => t.root).map(t => t.scope), local)
        + style(targets.filter(t => !t.root).map(t => t.scope), node.block.children.toArray().map(p => generate(p)));
    }).join('\n');
  }
  if (tree.type !== 'StyleSheet') throw Error('Expected a CSS stylesheet.');
  return rules(tree.children);
}
