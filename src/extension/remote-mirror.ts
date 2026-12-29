import { posix, join, relative, sep } from 'node:path';
import { lstat, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { references, relativeHref, replaceReferences, within } from './attachment-paths';

export interface Stamp { size: number; mtime: number }
export interface RemoteStore {
  stat(path: string): Promise<Stamp | undefined>;
  read(path: string, size: number): Promise<Uint8Array>;
  update(path: string, data: Uint8Array, expected: Stamp): Promise<void>;
  insert(name: string, bytes: Uint8Array): Promise<string>;
  save(expected: string, next: string): Promise<void>;
}
interface Asset { local: Stamp; remote: Stamp; target: string }
interface State { base: string; assets: Record<string, Asset> }
export interface Limits { bytes: number; types: string[] }

const equal = (a: Stamp | undefined, b: Stamp) => a?.size === b.size && a.mtime === b.mtime;
async function localStat(file: string) {
  try {
    const s = await lstat(file);
    if (!s.isFile()) throw Error('Expected a regular file: ' + file);
    return { size: s.size, mtime: s.mtimeMs };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
}

export class Conflict extends Error {
  constructor(readonly local: string, readonly remote: string) { super('Both copies changed.'); }
}

// Each remote note has a private directory. Keep the saved revision outside the tree
// opened by the editor so a relative link cannot read or upload session metadata.
export class RemoteMirror {
  readonly tree: string;
  readonly file: string;
  private readonly metadata: string;
  private state!: State;
  constructor(folder: string, readonly root: string, readonly note: string, private store: RemoteStore) {
    this.tree = join(folder, 'files');
    this.metadata = join(folder, 'state.json');
    this.file = this.localPath(note);
  }

  private localPath(path: string) {
    const parts = posix.relative(this.root, path).split('/');
    if (!within(this.root, path) || parts.some(part => !part || /[\\:\x00-\x1f]/.test(part) ||
      (process.platform === 'win32' && /[. ]$/.test(part)))) throw Error('Invalid mirror path: ' + path);
    return join(this.tree, ...parts);
  }

  // Do not follow a local symlink introduced by the external application.
  private async ensureParent(file: string) {
    let dir = this.tree;
    for (const part of relative(this.tree, file).split(sep).slice(0, -1)) {
      dir = join(dir, part);
      try { await mkdir(dir); }
      catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || !(await lstat(dir)).isDirectory()) throw e; }
    }
  }

  private async persist() {
    const tmp = this.metadata + '.' + randomUUID();
    await writeFile(tmp, JSON.stringify(this.state), { flag: 'wx' });
    await rename(tmp, this.metadata);
  }

  async open(remote: string) {
    await mkdir(this.tree, { recursive: true });
    if (!(await lstat(this.tree)).isDirectory()) throw Error('Invalid mirror directory.');
    await this.ensureParent(this.file);
    const exists = await localStat(this.file);
    if (await localStat(this.metadata)) this.state = JSON.parse(await readFile(this.metadata, 'utf8'));
    else this.state = { base: remote, assets: {} };
    if (!exists) {
      await writeFile(this.file, remote, { flag: 'wx' });
      this.state.base = remote;
    }
    await this.persist();
  }

  private async readNote() {
    await this.ensureParent(this.file);
    if (!await localStat(this.file)) throw Error('Waiting for the external editor to finish saving.');
    return (await readFile(this.file, 'utf8')).replace(/^\uFEFF/, '');
  }

  private pathFor(ref: string) {
    const path = posix.join(posix.dirname(this.note), ref);
    if (!within(this.root, path) || path === this.note || posix.relative(this.root, path).split('/').some(p => /^\.(?:git|vscode)$/i.test(p))) return;
    return path;
  }

  private canonical(source: string) {
    if (this.state.base.includes('\n')) source = source.replace(/\r?\n/g, this.state.base.includes('\r\n') ? '\r\n' : '\n');
    if (!Object.keys(this.state.assets).length) return source;
    const changes = new Map<string, string>();
    for (const ref of references(source)) {
      const path = this.pathFor(ref.path);
      const target = path && this.state.assets[path]?.target;
      if (target && target !== path) changes.set(ref.path, relativeHref(this.note, target));
    }
    return changes.size ? replaceReferences(source, changes) : source;
  }

  private async upload(source: string) {
    if (source === this.state.base && !Object.keys(this.state.assets).length) return;
    const original = new Set(references(this.state.base).map(ref => this.pathFor(ref.path)));
    const visited = new Set<string>();
    for (const ref of references(source)) {
      const path = this.pathFor(ref.path);
      if (!path || visited.has(path)) continue;
      visited.add(path);
      const asset = this.state.assets[path];
      if (!asset && original.has(path)) continue;
      const file = this.localPath(path);
      await this.ensureParent(file);
      const local = await localStat(file);
      if (!local || (asset && equal(local, asset.local))) continue;
      const bytes = await readFile(file);
      if (!equal(await localStat(file), local)) throw Error('Attachment changed while reading: ' + file);
      let target: string;
      if (asset) {
        target = asset.target;
        await this.store.update(target, bytes, asset.remote);
      } else {
        target = await this.store.insert(posix.basename(path), bytes);
      }
      const remote = await this.store.stat(target);
      if (!remote) throw Error('Missing uploaded attachment: ' + target);
      this.state.assets[path] = { target, local, remote };
      await this.persist();
    }
  }

  async sync(remote: string, resolution?: Conflict) {
    const raw = await this.readNote();
    const local = this.canonical(raw);
    const changed = local !== this.state.base;
    if (changed && remote !== this.state.base && local !== remote &&
      (resolution?.local !== local || resolution?.remote !== remote)) throw new Conflict(local, remote);
    if (!changed && remote !== this.state.base) {
      await this.refreshNote(raw, remote);
    } else {
      await this.upload(raw);
      const next = this.canonical(raw);
      if (next !== remote) await this.store.save(remote, next);
      remote = next;
    }
    const modified = this.state.base !== remote;
    if (modified) {
      this.state.base = remote;
      await this.persist();
    }
    return modified;
  }

  private async refreshNote(expected: string, remote: string) {
    const tmp = this.metadata + '.' + randomUUID();
    await writeFile(tmp, remote, { flag: 'wx' });
    if (await this.readNote() !== expected) {
      await unlink(tmp);
      throw Error('Local note changed during refresh.');
    }
    await rename(tmp, this.file);
  }

  async useRemote(conflict: Conflict, remote: string) {
    const raw = await this.readNote();
    if (remote !== conflict.remote || this.canonical(raw) !== conflict.local)
      throw Error('Document changed. Compare again.');
    await this.refreshNote(raw, remote);
    this.state.base = remote;
    await this.persist();
  }

  async download(limits: Limits, interrupted: () => boolean,
    commit: (apply: () => Promise<void>) => Promise<void> = apply => apply()) {
    const visited = new Set<string>();
    let updated = false;
    try {
      for (const ref of references(await this.readNote())) {
        if (interrupted()) return;
        const path = this.pathFor(ref.path);
        if (!path || visited.has(path) || !limits.types.includes(posix.extname(path).slice(1).toLowerCase())) continue;
        visited.add(path);
        const asset = this.state.assets[path];
        const target = asset?.target ?? path;
        const remote = await this.store.stat(target);
        if (!remote || remote.size > limits.bytes) continue;
        const file = this.localPath(path);
        await this.ensureParent(file);
        const local = await localStat(file);
        if (local && (!asset || !equal(local, asset.local) || equal(remote, asset.remote))) continue;
        if (interrupted()) return;
        const bytes = await this.store.read(target, remote.size);
        if (bytes.length !== remote.size || !equal(await this.store.stat(target), remote)) continue;
        await commit(async () => {
          // A local save or an upload may have completed while the bytes were in flight.
          if (this.state.assets[path] !== asset) return;
          const current = await localStat(file);
          if (local ? !equal(current, local) : current) return;
          await writeFile(file, bytes, { flag: local ? 'w' : 'wx' });
          this.state.assets[path] = { target, local: (await localStat(file))!, remote };
          updated = true;
        });
      }
    } finally { if (updated) await commit(() => this.persist()); }
  }
}
