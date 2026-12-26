import { posix } from 'node:path';
import { parser } from '@lezer/markdown';

export interface AttachmentLayout {
  directory: string;
  fileName: string;
  root?: string;
}

export const defaults: AttachmentLayout = { directory: '{{noteFileName}}.assets', fileName: '' };

function expand(pattern: string, note: string, now: Date, original = '') {
  const stamp = [now.getFullYear(), now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes(),
    now.getSeconds(), now.getMilliseconds()].map((n, i) => String(n).padStart(i === 6 ? 3 : 2, '0')).join('');
  const tokens: Record<string, string> = {
    noteFileName: posix.parse(note).name, originalFileName: original,
    date: stamp.slice(0, 8), timestamp: stamp,
  };
  return pattern.replace(/\{\{([^{}]+)\}\}/g, (_, token: string) => {
    if (!Object.hasOwn(tokens, token) || !tokens[token]) throw Error('Unknown attachment token: ' + token);
    return tokens[token];
  });
}

export function within(root: string, path: string) {
  const relative = posix.relative(root, path);
  return relative !== '..' && !relative.startsWith('../') && !posix.isAbsolute(relative);
}

export function attachmentDirectory(note: string, layout: AttachmentLayout, now: Date) {
  const pattern = layout.directory.trim() || defaults.directory;
  const base = posix.dirname(note);
  if (pattern.startsWith('/') && !layout.root) throw Error('Choose a workspace for a root-relative attachment path.');
  const folder = expand(pattern, note, now);
  const directory = posix.join(pattern.startsWith('/') ? layout.root! : base, folder);
  if (/[\\:\x00-\x1f]/.test(folder) || !within(layout.root ?? base, directory) ||
      folder.split('/').some(part => /^\.(?:git|vscode)$/i.test(part)))
    throw Error('Invalid attachment directory: ' + folder);
  return directory;
}

export function attachmentName(note: string, name: string, type: string, paste: boolean, now: Date, pattern: string) {
  const screenshot = paste && type.startsWith('image/') && (!name || /^image\.(?:png|bmp|jpe?g|webp)$/i.test(name));
  const valid = (text: string) => text && text !== '.' && text !== '..' && !/[\\/\x00-\x1f:]/.test(text);
  if (!valid(name) && !(screenshot && !name)) throw Error('Invalid attachment filename');
  const { name: stem, ext } = posix.parse(name);
  const suffix = ext || (screenshot ? ({ 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/bmp': '.bmp' } as Record<string,string>)[type] || '.png' : '');
  const base = expand(pattern.trim() || (screenshot ? '{{noteFileName}}-{{timestamp}}' : '{{originalFileName}}'), note, now, stem || 'image');
  if (!valid(base)) throw Error('Invalid attachment filename');
  return base + suffix;
}

export function relativeHref(note: string, path: string) {
  const relative = posix.relative(posix.dirname(note), path);
  return (relative.startsWith('../') ? '' : './') + relative.replace(/[\s%#?()<>[\]\\&]/gu,
    char => char === '(' ? '%28' : char === ')' ? '%29' : encodeURIComponent(char));
}

export interface Reference { from: number; to: number; path: string }

// Keep source offsets, including CRLF and link titles. Code examples do not contain attachment references.
export function references(source: string): Reference[] {
  const result: Reference[] = [];
  function add(from: number, raw: string) {
    const value = raw.split(/[?#]/, 1)[0];
    let path: string;
    try { path = decodeURIComponent(value.replace(/\\([() ])/g, '$1')); } catch { return; }
    if (!path || /^[\\/]|[\\:\x00-\x1f]/.test(path) || !posix.extname(path) || /\.(md|markdown)$/i.test(path)) return;
    result.push({ from, to: from + value.length, path });
  }
  parser.parse(source).iterate({ enter(node) {
    const { name, from, to } = node;
    if (name === 'URL') {
      const raw = source.slice(from, to);
      if (raw.startsWith('<')) add(from + 1, raw.slice(1, -1));
      else add(from, raw);
    } else if (name === 'HTMLTag' || name === 'HTMLBlock') {
      const raw = source.slice(from, to);
      for (const m of raw.matchAll(/<(?:img|audio|video|source)\b[^>]*?\s(?:src|poster)\s*=\s*(["'])(.*?)\1/gi))
        add(from + m.index! + m[0].length - m[2].length - 1, m[2]);
    } else if (name === 'Image' && source.startsWith('![[', from) && source.slice(to - 2, to) === ']]') {
      add(from + 3, source.slice(from + 3, to - 2).split('|')[0]);
      return false;
    }
  } });
  return result;
}

export function replaceReferences(source: string, paths: Map<string, string>) {
  for (const ref of references(source).reverse()) {
    const next = paths.get(ref.path);
    if (next) source = source.slice(0, ref.from) + next + source.slice(ref.to);
  }
  return source;
}

// Move only dedicated note folders. Shared folders stay put, even when the note changes parent.
export function relocation(source: string, before: string, after: string, layout: AttachmentLayout) {
  const paths = new Map<string, string>(), folders = new Map<string, string>();
  const pattern = layout.directory.trim() || defaults.directory;
  const owned = posix.normalize(pattern).includes('{{noteFileName}}');
  const oldParent = posix.dirname(before);
  const base = pattern.startsWith('/') ? layout.root! : oldParent;
  const escaped = (s: string) => s.replace(/[.*+?^$}{()|[\]\\]/g, '\\$&');
  const old = posix.join(base, pattern).split(/(\{\{\w+\}\})/).map(part => {
    if (part === '{{noteFileName}}') return escaped(posix.parse(before).name);
    if (part === '{{date}}') return '(\\d{8})';
    if (part === '{{timestamp}}') return '(\\d{17})';
    return escaped(part);
  }).join('');
  const match = new RegExp('^' + old.replace(/\/$/, '') + '/[^/]+$');
  for (const ref of references(source)) {
    const path = posix.join(oldParent, ref.path);
    const m = match.exec(path);
    if (!m) continue;
    const from = posix.dirname(path);
    let to = from;
    if (owned) {
      let i = 1;
      const directory = pattern.replace(/\{\{(?:date|timestamp)\}\}/g, () => m[i++]);
      to = attachmentDirectory(after, { ...layout, directory }, new Date());
      if (from !== to) folders.set(from, to);
    }
    const target = posix.join(to, posix.basename(path));
    if (target !== posix.join(posix.dirname(after), ref.path)) paths.set(ref.path, relativeHref(after, target));
  }
  return { folders, paths };
}
