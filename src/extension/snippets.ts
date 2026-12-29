import * as vscode from 'vscode';
import { checkWorkspacePath } from './workspace-path';
import { contentCSS } from './content-css';

const directory = '.vscode/paraflow/snippets';
interface Snippet { name: string; enabled: boolean; css?: string; error?: string }
interface State { files: Snippet[]; revision: number; timer?: ReturnType<typeof setTimeout> }

export class Snippets {
  private roots = new Map<string, State>();

  constructor(private readonly context: vscode.ExtensionContext, private readonly changed: (root?: string) => void) {
    const watcher = vscode.workspace.createFileSystemWatcher('**/' + directory + '/*.{css,CSS}');
    const change = (uri: vscode.Uri) => {
      const folder = vscode.workspace.getWorkspaceFolder(uri);
      if (!folder || !vscode.workspace.isTrusted) return;
      const state = this.roots.get(folder.uri.toString());
      if (!state || vscode.workspace.asRelativePath(uri, false).replaceAll('\\', '/').split('/').slice(0, -1).join('/') !== directory) return;
      clearTimeout(state.timer);
      state.timer = setTimeout(() => void this.load(folder, state), 120);
    };
    context.subscriptions.push(watcher, watcher.onDidCreate(change), watcher.onDidChange(change), watcher.onDidDelete(change),
      vscode.workspace.onDidSaveTextDocument(doc => { if (/\.css$/i.test(doc.uri.path)) change(doc.uri); }),
      vscode.workspace.onDidGrantWorkspaceTrust(() => this.changed()),
      vscode.workspace.onDidChangeWorkspaceFolders(event => {
        for (const { uri } of event.removed) this.roots.delete(uri.toString());
        this.changed();
      }));
  }

  private folder(uri: vscode.Uri) {
    return vscode.workspace.isTrusted && ['file', 'vscode-remote'].includes(uri.scheme)
      ? vscode.workspace.getWorkspaceFolder(uri) : undefined;
  }

  list(uri: vscode.Uri) {
    const folder = this.folder(uri);
    if (!folder) return;
    const key = folder.uri.toString();
    let state = this.roots.get(key);
    if (!state) {
      state = { files: [], revision: 0 };
      this.roots.set(key, state);
      void this.load(folder, state);
    }
    return state.files;
  }

  private async load(folder: vscode.WorkspaceFolder, state: State) {
    const key = folder.uri.toString();
    const current = ++state.revision;
    const dir = vscode.Uri.joinPath(folder.uri, directory);
    const active = this.context.workspaceState.get<string[]>('snippets:' + key, []);
    const files: Snippet[] = [];
    try {
      const exists = await checkWorkspacePath(folder.uri, dir);
      const entries = exists ? await vscode.workspace.fs.readDirectory(dir) : [];
      for (const [name, type] of entries) {
        if (type !== vscode.FileType.File || !/\.css$/i.test(name)) continue;
        const file: Snippet = { name, enabled: active.includes(name) };
        files.push(file);
        if (!file.enabled) continue;
        try {
          const data = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(dir, name));
          file.css = contentCSS(new TextDecoder().decode(data));
        } catch (error) {
          file.css = state.files.find(f => f.name === name)?.css;
          file.error = String(error);
        }
      }
    } catch (error) {
      if ((error as vscode.FileSystemError).code !== 'FileNotFound')
        void vscode.window.showWarningMessage('ParaFlow · ' + String(error));
    }
    if (current !== state.revision || state !== this.roots.get(key) || !vscode.workspace.isTrusted) return;
    if (!files.length && !state.files.length) return;
    state.files = files.sort((a, b) => a.name.localeCompare(b.name, 'en'));
    this.changed(key);
  }

  async action(uri: vscode.Uri, action: string, name?: string, enabled?: boolean) {
    const folder = this.folder(uri);
    if (!folder) return;
    const key = folder.uri.toString();
    const state = this.roots.get(key);
    if (!state) return;
    const dir = vscode.Uri.joinPath(folder.uri, directory);
    if (action === 'folder') {
      await checkWorkspacePath(folder.uri, dir);
      await vscode.workspace.fs.createDirectory(dir);
      await vscode.commands.executeCommand('revealInExplorer', dir);
    } else if (action === 'toggle' && typeof enabled === 'boolean' && state.files.some(f => f.name === name)) {
      const names = new Set(this.context.workspaceState.get<string[]>('snippets:' + key, []));
      if (enabled) names.add(name!); else names.delete(name!);
      await this.context.workspaceState.update('snippets:' + key, [...names]);
    } else if (action !== 'refresh') return;
    await this.load(folder, state);
  }
}
