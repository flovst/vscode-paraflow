import { unzipSync } from 'fflate/browser';
import { posix } from 'node:path';
import { contentCSS } from './content-css';

export const maxThemeSize = 64 * 1024 * 1024;
const mime = new Map(Object.entries({
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
}));
const text = new TextDecoder('utf-8', { fatal: true });
export type ThemeScheme = 'dark' | 'light' | 'adaptive';
export interface ThemeInfo { id: string; name: string; scheme: ThemeScheme }

function checkPath(path: string) {
  for (const name of path.split('/')) {
    if (!name || /[<>:"\\|?*\x00-\x1f]|[. ]$/u.test(name) ||
        /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name) || name === '__proto__')
      throw Error('Invalid theme path: ' + path);
  }
}

// Validate the complete directory before using an entry. Nothing is extracted to disk.
export function unpackTheme(bytes: Uint8Array, fallback: string, variant?: number) {
  const names = new Set<string>();
  let total = 0;
  if (bytes.length > maxThemeSize) throw Error('Theme exceeds 64 MiB.');
  const files = unzipSync(bytes, { filter(file) {
    const path = file.name.replace(/\/$/, '');
    checkPath(path);
    const key = path.normalize().toLowerCase();
    if (names.has(key)) throw Error('Duplicate theme path: ' + path);
    names.add(key);
    total += file.originalSize;
    if (names.size > 2000 || total > maxThemeSize) throw Error('Theme exceeds 2,000 entries or 64 MiB.');
    return !file.name.endsWith('/') && !file.name.startsWith('__MACOSX/');
  } });
  const paths = Object.keys(files).filter(p => !p.split('/').includes('source'));
  const manifests = paths.filter(p => posix.basename(p) === 'theme.json');
  const main = manifests.sort((a,b) => a.split('/').length - b.split('/').length)[0];
  function manifest(path: string) {
    if (!Object.hasOwn(files, path)) throw Error('Missing theme manifest: ' + path);
    const value = JSON.parse(text.decode(files[path]));
    if (!value || typeof value !== 'object' || Array.isArray(value) || (value.schemaVersion ?? 1) !== 1)
      throw Error('Invalid theme.json.');
    return value;
  }
  const meta = main ? manifest(main) : {};
  const base = main ? posix.dirname(main) : '.';
  const entries: { path: string; name: string; scheme: ThemeScheme }[] = [];
  const add = (path: string, value: Record<string, unknown>) => {
    if (!Object.hasOwn(files, path)) throw Error('Expected theme.css or a single CSS file.');
    const name = value.name ?? fallback;
    const scheme = value.colorScheme ?? 'adaptive';
    if (typeof name !== 'string' || !name.trim() || name.length > 120 ||
        (scheme !== 'dark' && scheme !== 'light' && scheme !== 'adaptive'))
      throw Error('Invalid theme name or color scheme.');
    entries.push({ path, name: name.trim(), scheme });
  };
  const shared = meta.type === 'package';
  if (shared) {
    // ParaFlow collections keep sibling themes and their common assets in a single archive.
    if (!Array.isArray(meta.themes) || !meta.themes.length || new Set(meta.themes).size !== meta.themes.length)
      throw Error('Expected distinct themes in the package.');
    const ids = new Set<string>();
    for (const dir of meta.themes) {
      if (typeof dir !== 'string' || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(dir) || dir === 'assets' || dir === 'source')
        throw Error('Invalid theme directory.');
      const child = manifest(posix.join(base, dir, 'theme.json'));
      if (child.type === 'package' || typeof child.id !== 'string' || ids.has(child.id)) throw Error('Invalid theme id.');
      ids.add(child.id);
      add(posix.join(base, dir, 'theme.css'), child);
    }
  } else {
    if (manifests.length > 1) throw Error('Choose a ZIP with one theme or a ParaFlow package.');
    const candidates = paths.filter(p => /\.css$/i.test(p));
    const named = candidates.filter(p => posix.basename(p) === 'theme.css');
    const path = main ? posix.join(base, 'theme.css')
      : named.length === 1 ? named[0] : candidates.length === 1 ? candidates[0] : undefined;
    if (!path) throw Error('Expected theme.css or a single CSS file.');
    add(path, meta);
  }
  const render = (main: string, validateOnly = false) => {
    const parent = posix.dirname(main);
    let embedded = 0;
    const resource = (value: string) => {
      if (/^data:(?:image\/(?:png|jpeg|webp|gif|svg\+xml)|font\/(?:ttf|otf|woff2?));base64,[a-z0-9+/=]+$/i.test(value)) return value;
      const path = decodeURIComponent(value.split(/[?#]/)[0]).replace(/^\.\//, '');
      const common = shared && path.startsWith('../assets/');
      checkPath(common ? path.slice(3) : path);
      const key = posix.join(parent, path);
      const type = mime.get(posix.extname(path).slice(1).toLowerCase());
      if (!type || !Object.hasOwn(files, key)) throw Error('Unknown theme resource: ' + path);
      embedded += files[key].length;
      if (embedded > maxThemeSize) throw Error('Embedded resources exceed 64 MiB.');
      if (validateOnly) return path;
      return 'data:' + type + ';base64,' + Buffer.from(files[key]).toString('base64');
    };
    const overrides = posix.join(parent, 'overrides.css');
    const css = [...new Set([main, overrides])].filter(path => Object.hasOwn(files, path))
      .map(path => contentCSS(text.decode(files[path]), resource)).join('\n');
    if (!css.trim()) throw Error('Empty theme.');
    return css;
  };
  // Check the full package once at import. Only retain CSS for the requested variant.
  const selected = variant ?? 0;
  if (!entries[selected]) throw Error('Unknown theme variant.');
  if (variant === undefined) for (const entry of entries.slice(1)) render(entry.path, true);
  const themes = entries.map(({name, scheme}) => ({ name, scheme }));
  return { ...themes[selected], css: render(entries[selected].path), themes };
}
