import * as vscode from 'vscode';
import { setImmediate } from 'node:timers/promises';
import { createWikiIndex, type WikiSuggestion } from '../../core/preview/wikiIndex';
import { parser } from '@lezer/markdown';
import { Text } from '@codemirror/state';
import { listMarkdownHeadings } from '../../core/editor/links/fragments';

const markdown = '**/*.{[mM][dD],[mM][aA][rR][kK][dD][oO][wW][nN]}';
const excluded = '{**/.git/**,**/node_modules/**}';
const zh = () => vscode.env.language.startsWith('zh');

class FolderNotes implements vscode.Disposable {
  readonly index = createWikiIndex([], { caseSensitive: process.platform !== 'win32' });
  private readonly watcher: vscode.FileSystemWatcher;
  private changes?: (() => void)[] = [];
  readonly ready: Promise<void>;
  constructor(readonly folder: vscode.WorkspaceFolder) {
    const pattern = new vscode.RelativePattern(folder, markdown);
    this.watcher = vscode.workspace.createFileSystemWatcher(pattern, false, true, false);
    const update = (uri: vscode.Uri, add: boolean) => {
      const apply = () => this.update(uri, add);
      if (this.changes) this.changes.push(apply);
      else apply();
    };
    this.watcher.onDidCreate(uri => update(uri, true));
    this.watcher.onDidDelete(uri => update(uri, false));
    this.ready = Promise.resolve(vscode.workspace.findFiles(pattern, excluded)).then(async files => {
      for (let i = 0; i < files.length; i++) {
        if (i && i % 1000 === 0) await setImmediate();
        this.update(files[i], true);
      }
      // File events may land between starting the scan and receiving its results.
      for (const apply of this.changes!) apply();
      this.changes = undefined;
    });
  }
  private update(uri: vscode.Uri, add: boolean) {
    if (vscode.workspace.getWorkspaceFolder(uri)?.uri.toString() !== this.folder.uri.toString()) return;
    const path = vscode.workspace.asRelativePath(uri, false).replaceAll('\\', '/');
    if (/(^|\/)(?:\.git|node_modules)\//.test(path)) return;
    if (add) this.index.add(path, path);
    else this.index.remove(path);
  }
  uri(path: string) { return vscode.Uri.joinPath(this.folder.uri, path); }
  dispose() { this.watcher.dispose(); }
}

export class WorkspaceWiki implements vscode.Disposable {
  private roots = new Map<string, FolderNotes>();
  private headings = new WeakMap<vscode.TextDocument, { version: number; labels: string[] }>();
  private folders = vscode.workspace.onDidChangeWorkspaceFolders(() => this.reset());
  private renames = vscode.workspace.onDidRenameFiles(event => {
    // Folder moves can be reported as a single event without child events.
    if (event.files.some(file => !/\.(?:md|markdown)$/i.test(file.oldUri.path))) this.reset();
  });
  private reset() {
    for (const root of this.roots.values()) root.dispose();
    this.roots.clear();
  }
  dispose() { this.folders.dispose(); this.renames.dispose(); this.reset(); }

  private async notes(base: vscode.Uri) {
    const folder = vscode.workspace.getWorkspaceFolder(base);
    if (!folder) return;
    const key = folder.uri.toString();
    let root = this.roots.get(key);
    if (!root) this.roots.set(key, root = new FolderNotes(folder));
    try { await root.ready; }
    catch (error) {
      if (this.roots.get(key) === root) { root.dispose(); this.roots.delete(key); }
      throw error;
    }
    if (this.roots.get(key) === root) return root;
  }

  async search(base: vscode.Uri, query: string): Promise<WikiSuggestion[]> {
    const sep = query.indexOf('#');
    const root = await this.notes(base);
    if (!root) return [];
    if (sep < 0) return root.index.suggest(query);
    const name = query.slice(0, sep);
    const resolved = root.index.resolve(name);
    if (resolved.kind !== 'ready') return [];
    // Read just the selected target, including any unsaved edits.
    const doc = await vscode.workspace.openTextDocument(root.uri(resolved.relativePath));
    let cached = this.headings.get(doc);
    if (cached?.version !== doc.version) {
      const text = Text.of(doc.getText().split(/\r\n?|\n/));
      const labels = listMarkdownHeadings(text, parser.parse(text.toString())).map(h => h.label);
      this.headings.set(doc, cached = { version: doc.version, labels });
    }
    const term = query.slice(sep + 1).toLowerCase();
    return cached.labels.filter(label => !/[[\]|\n]/.test(label) && label.toLowerCase().includes(term))
      .slice(0, 60).map(label => ({ label, path: resolved.relativePath, target: name + '#' + label }));
  }

  async choose(base: vscode.Uri, target: string, current: () => boolean) {
    const root = await this.notes(base);
    if (!current()) return;
    if (!root) {
      void vscode.window.showInformationMessage(zh() ? '请打开笔记所在的工作区文件夹。' : 'Open the workspace folder containing this note.');
      return;
    }
    const result = root.index.resolve(target);
    if (result.kind === 'fragment') return { uri: base, anchor: result.fragment };
    if (result.kind === 'missing') {
      void vscode.window.showInformationMessage((zh() ? '未找到笔记 · ' : 'Note not found · ') + target);
      return;
    }
    const path = result.kind === 'ready' ? result.relativePath : await vscode.window.showQuickPick(
      result.candidates.map(item => item.relativePath),
      { placeHolder: zh() ? '选择要打开的同名笔记' : 'Choose a matching note' });
    if (path && current() && this.roots.get(root.folder.uri.toString()) === root)
      return { uri: root.uri(path), anchor: result.heading ?? '' };
  }
}
