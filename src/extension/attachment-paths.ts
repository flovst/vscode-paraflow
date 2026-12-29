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
      for (const tag of raw.matchAll(/<(?:img|audio|video|source)\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi)) {
        for (const attr of tag[0].matchAll(/\s([^\s=]+)\s*=\s*(["'])(.*?)\2/gs)) {
          if (/^(?:src|poster)$/i.test(attr[1]))
            add(from + tag.index! + attr.index! + attr[0].length - attr[3].length - 1, attr[3]);
        }
      }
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

export interface PathMove { from: string; to: string }

// A folder rename from Explorer represents all its descendants. Resolve once against
// the old tree so two independent moves in one event cannot cascade into each other.
export function movedPath(path: string, moves: readonly PathMove[]): string {
  const move = moves.find(({ from }) => path === from || path.startsWith(from + '/'));
  return move ? move.to + path.slice(move.from.length) : path;
}

export function relink(source: string, before: string, after: string, moves: readonly PathMove[], root: string) {
  const paths = new Map<string, string>();
  for (const ref of references(source)) {
    const old = posix.join(posix.dirname(before), ref.path);
    if (!within(root, old)) continue;
    const next = movedPath(old, moves);
    if (next !== posix.join(posix.dirname(after), ref.path)) paths.set(ref.path, relativeHref(after, next));
  }
  return paths.size ? replaceReferences(source, paths) : source;
}

// Only a directory named for this note belongs to it. Dates and collision suffixes
// come from the existing path, not the day the user renames the note.
export function dedicatedFolders(source: string, before: string, after: string, layout: AttachmentLayout) {
  const folders = new Map<string, string>();
  const pattern = layout.directory.trim() || defaults.directory;
  if (!posix.normalize(pattern).includes('{{noteFileName}}')) return folders;
  const base = pattern.startsWith('/') ? layout.root! : posix.dirname(before);
  const escaped = (s: string) => s.replace(/[.*+?^$}{()|[\]\\]/g, '\\$&');
  const old = posix.join(base, pattern).split(/(\{\{\w+\}\})/).map(part => {
    if (part === '{{noteFileName}}') return escaped(posix.parse(before).name);
    if (part === '{{date}}') return '(\\d{8})';
    if (part === '{{timestamp}}') return '(\\d{17})';
    return escaped(part);
  }).join('');
  const match = new RegExp('^(' + old.replace(/\/$/, '') + '(?: [1-9]\\d*)?)/');
  for (const ref of references(source)) {
    const m = match.exec(posix.join(posix.dirname(before), ref.path));
    if (!m || folders.has(m[1])) continue;
    let i = 2;
    const directory = pattern.replace(/\{\{(?:date|timestamp)\}\}/g, () => m[i++]);
    const to = attachmentDirectory(after, { ...layout, directory }, new Date());
    if (m[1] !== to) folders.set(m[1], to);
  }
  return folders;
}

export async function reserveFolder(target: string, reserved: Set<string>, exists: (path: string) => Promise<boolean>) {
  let next = target;
  for (let i = 1; reserved.has(next) || await exists(next); i++) next = target + ' ' + i;
  reserved.add(next);
  return next;
}

export async function moveWithRollback(folders: readonly PathMove[], move: (from: string, to: string) => Promise<void>,
  updateLinks: () => Promise<void>) {
  const moved: PathMove[] = [];
  try {
    for (const folder of folders) {
      await move(folder.from, folder.to);
      moved.push(folder);
    }
    await updateLinks();
  } catch (error) {
    const failures: string[] = [];
    for (const { from, to } of moved.reverse()) {
      try { await move(to, from); }
      catch { failures.push(to + ' → ' + from); }
    }
    if (failures.length) throw Error(String(error) + ' · Could not restore ' + failures.join(', '));
    throw error;
  }
}
