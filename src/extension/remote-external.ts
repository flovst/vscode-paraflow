import * as vscode from 'vscode';
import { watch } from 'node:fs';
import { createHash } from 'node:crypto';
import { posix, join, relative } from 'node:path';
import { attach, stat } from './attachment-host';
import { references, relativeHref } from './attachment-paths';
import { Conflict, RemoteMirror, type RemoteStore } from './remote-mirror';

const { workspace, window } = vscode;
const label = (cn: string, en: string) => vscode.env.language.startsWith('zh') ? cn : en;

type AttachmentChanged = (note: vscode.Uri, href: string) => void;

function remoteStore(uri: vscode.Uri, saveDocument: (doc: vscode.TextDocument) => Promise<void>, changed?: AttachmentChanged): RemoteStore {
  const at = (path: string) => uri.with({ path, query: '', fragment: '' });
  return {
    async stat(path) {
      const info = await stat(at(path));
      if (!info || info.type !== vscode.FileType.File) return;
      return { size: info.size, mtime: info.mtime };
    },
    async read(path) { return workspace.fs.readFile(at(path)); },
    async update(path, data, expected) {
      const current = await this.stat(path);
      if (!current || current.mtime !== expected.mtime || current.size !== expected.size)
        throw Error(label('远程附件已更改，已保留本地文件。','Remote attachment changed. Local file kept.') + ' ' + path);
      await workspace.fs.writeFile(at(path), data);
      changed?.(uri, relativeHref(uri.path, path));
    },
    async insert(name, bytes) {
      const result = await attach(uri, [{ name, data: new Uint8Array(bytes).buffer, type: '' }], false);
      const ref = references(result.markdown)[0];
      if (!ref) throw Error(result.errors.join('\n') || 'Could not insert attachment.');
      return posix.join(posix.dirname(uri.path), ref.path);
    },
    async save(expected, next) {
      const doc = await workspace.openTextDocument(uri);
      if (doc.isDirty || doc.getText() !== expected) throw Error('Document changed during upload.');
      const edit = new vscode.WorkspaceEdit();
      edit.replace(uri, new vscode.Range(doc.positionAt(0), doc.positionAt(expected.length)), next);
      if (!await workspace.applyEdit(edit) || doc.getText().replace(/\r\n/g, '\n') !== next.replace(/\r\n/g, '\n'))
        throw Error('Document changed during upload.');
      await saveDocument(doc);
    },
  };
}

class Session implements vscode.Disposable {
  private readonly mirror: RemoteMirror;
  private readonly subscriptions: vscode.Disposable[] = [];
  private timer?: NodeJS.Timeout;
  private running = Promise.resolve();
  private closed = false;
  private refresh = true;
  private noteChanges = 0;
  private notified = false;
  private conflict?: Conflict;
  private pending?: { doc: vscode.TextDocument; version: number };

  constructor(private readonly uri: vscode.Uri, folder: string, changed?: AttachmentChanged) {
    const root = workspace.getWorkspaceFolder(uri)?.uri.path ?? posix.dirname(uri.path);
    this.mirror = new RemoteMirror(folder, root, uri.path, remoteStore(uri, doc => this.saveDocument(doc), changed));
  }

  private async saveDocument(doc: vscode.TextDocument) {
    this.pending = { doc, version: doc.version };
    // A new edit can make save() return false after VS Code has already fired onDidSave.
    if (!await doc.save() && this.pending)
      throw Error(label('未能保存远程笔记。', 'Could not save the remote note.'));
  }

  async start(doc: vscode.TextDocument) {
    await this.mirror.open(doc.getText());
    const note = relative(this.mirror.tree, this.mirror.file);
    const watcher = watch(this.mirror.tree, { recursive: true }, (_, path) => {
      if (!path || path === note) this.noteChanges++;
      this.schedule();
    });
    watcher.on('error', error => void window.showErrorMessage('ParaFlow · ' + error.message));
    const current = (document: vscode.TextDocument) => document.uri.toString() === this.uri.toString();
    this.subscriptions.push({ dispose: () => watcher.close() },
      workspace.onDidSaveTextDocument(document => {
        if (!current(document)) return;
        if (this.pending?.doc === document) this.pending = undefined;
        this.schedule(true);
      }),
      workspace.onDidChangeTextDocument(({document}) => {
        if (current(document) && !document.isDirty) this.schedule(true);
      }));
  }

  async launch(open: typeof vscode.env.openExternal) {
    this.noteChanges++;
    this.conflict = undefined;
    await this.run(false);
    if (!await open(vscode.Uri.file(this.mirror.file))) throw Error('Could not open ' + this.mirror.file);
    this.schedule(true);
  }

  private schedule(refresh = false, delay = 350) {
    if (this.closed) return;
    if (refresh) this.noteChanges++;
    this.refresh ||= refresh;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.run(true).catch(error => {
        if (!this.notified) {
          this.notified = true;
          void window.showWarningMessage('ParaFlow · ' + label('已保留本地修改，稍后重试。', 'Local changes kept. Retrying.') +
            ' ' + error.message + ' · ' + this.mirror.file);
        }
        this.schedule(true, 10000);
      });
    }, delay);
  }

  private run(background: boolean) {
    return this.enqueue(async () => {
      if (this.closed) return;
      const doc = await workspace.openTextDocument(this.uri);
      // Retry only this session's own failed save. Never save edits typed by the user.
      if (doc.isDirty && this.pending?.doc === doc && this.pending.version === doc.version) {
        await this.saveDocument(doc);
      }
      this.pending = undefined;
      if (doc.isDirty) return;
      const text = doc.getText();
      try {
        if (await this.mirror.sync(text)) this.refresh = true;
        this.conflict = undefined;
      } catch (e) {
        if (!(e instanceof Conflict)) throw e;
        if (e.local !== this.conflict?.local || e.remote !== this.conflict.remote) {
          this.conflict = e;
          void this.resolve(e).catch(error => void window.showErrorMessage('ParaFlow · ' + error.message));
        }
        return;
      }
      if (background && this.refresh) {
        this.refresh = false;
        const settings = workspace.getConfiguration('paraflow.external', this.uri);
        const types = settings.get<string>('attachmentTypes', '').toLowerCase().split(/[,\s]+/).map(t => t.replace(/^\./, ''));
        const bytes = settings.get<number>('maxAttachmentMB', 10) * 1024 * 1024;
        // Yield between files on save. Downloading a large gallery must not queue a text edit behind it.
        const revision = this.noteChanges;
        if (bytes > 0) await this.mirror.download({ types, bytes }, () => this.closed || this.noteChanges !== revision);
        if (this.noteChanges !== revision) this.refresh = true;
      }
      this.notified = false;
    });
  }

  private enqueue(task: () => Promise<void>) {
    const job = this.running.then(task);
    this.running = job.catch(() => {});
    return job;
  }

  private async resolve(conflict: Conflict) {
    const compare = label('比较', 'Compare'), useLocal = label('采用本地版本', 'Use Local'),
      useRemote = label('采用远程版本', 'Use Remote');
    const choice = await window.showWarningMessage('ParaFlow · ' + posix.basename(this.uri.path) +
      label(' 的本地和远程版本均有修改。',' has local and remote changes.'), compare, useLocal, useRemote);
    if (!choice || this.closed || this.conflict !== conflict) return;
    if (choice === compare) {
      await vscode.commands.executeCommand('vscode.diff', this.uri, vscode.Uri.file(this.mirror.file),
        label('远程 ↔ 本地', 'Remote ↔ Local') + ' · ' + posix.basename(this.uri.path));
      return;
    }
    await this.enqueue(async () => {
      const doc = await workspace.openTextDocument(this.uri);
      if (doc.isDirty || this.closed || this.conflict !== conflict) return;
      if (choice === useLocal) await this.mirror.sync(doc.getText(), conflict);
      else await this.mirror.useRemote(conflict, doc.getText());
      this.schedule(true);
    });
  }

  dispose() {
    this.closed = true;
    clearTimeout(this.timer);
    for (const sub of this.subscriptions) sub.dispose();
  }
}

export class ExternalEditors implements vscode.Disposable {
  private sessions = new Map<string, Promise<Session>>();
  constructor(private storage: vscode.Uri, private changed?: AttachmentChanged) {}
  async open(doc: vscode.TextDocument, open: typeof vscode.env.openExternal) {
    // A desktop UI host can expose its local profile as vscode-userdata during Remote SSH.
    if (!workspace.isTrusted || !['file', 'vscode-userdata'].includes(this.storage.scheme))
      throw Error(label('请使用受信任的工作区和本机扩展宿主。', 'Use a trusted workspace and a local extension host.'));
    const uri = doc.uri.with({ query: '', fragment: '' });
    const key = uri.toString();
    let session = this.sessions.get(key);
    if (!session) {
      const folder = join(this.storage.fsPath, 'external', createHash('sha256').update(key).digest('hex').slice(0, 24));
      const value = new Session(uri, folder, this.changed);
      session = value.start(doc).then(() => value, error => {
        value.dispose();
        this.sessions.delete(key);
        throw error;
      });
      this.sessions.set(key, session);
    }
    await (await session).launch(open);
  }
  dispose() {
    for (const session of this.sessions.values()) void session.then(s => s.dispose(), () => {});
    this.sessions.clear();
  }
}
