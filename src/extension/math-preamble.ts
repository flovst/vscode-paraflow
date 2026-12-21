import { randomUUID } from 'node:crypto';
import type * as vscode from 'vscode';

const actions = ['open', 'reload', 'import', 'export'] as const;
const filters = { 'TeX (.sty)': ['sty'] };

export class MathPreambles {
  private cache = new Map<string, { source: string }>();
  private busy = new Set<string>();
  constructor(private api: typeof vscode, private changed: (folder?: string) => void) {}

  private label(zh: string, en: string) {
    return this.api.env.language.startsWith('zh') ? zh : en;
  }
  private file(folder: vscode.WorkspaceFolder) {
    return this.api.Uri.joinPath(folder.uri, '.vscode', 'paraflow', 'preamble.sty');
  }
  private report(error: unknown) {
    void this.api.window.showErrorMessage('ParaFlow · preamble.sty · ' + (error instanceof Error ? error.message : String(error)));
  }
  register(context: vscode.ExtensionContext, active: () => vscode.Uri | undefined) {
    const { workspace, window, commands } = this.api;
    context.subscriptions.push(
      workspace.onDidGrantWorkspaceTrust(() => this.changed()),
      workspace.onDidChangeWorkspaceFolders(event => {
        for (const folder of event.removed) this.cache.delete(folder.uri.toString());
        this.changed();
      }));
    for (const action of actions) {
      context.subscriptions.push(commands.registerCommand('paraflow.' + action + 'MathPreamble', () =>
        this.run(action, active() ?? window.activeTextEditor?.document.uri).catch(error => this.report(error))));
    }
  }

  // Do not delay the initial document snapshot on remote file I/O. A successful
  // explicit reload/import replaces this entry, making a late startup read inert.
  source(document: vscode.Uri): string {
    const { workspace } = this.api;
    const folder = workspace.isTrusted && workspace.getWorkspaceFolder(document);
    if (!folder) return '';
    const key = folder.uri.toString();
    const cached = this.cache.get(key);
    if (cached) return cached.source;
    const entry = { source: '' };
    this.cache.set(key, entry);
    void this.read(this.file(folder)).then(bytes => bytes && this.validate(bytes)).then(source => {
      if (source && this.cache.get(key) === entry) {
        entry.source = source;
        this.changed(key);
      }
    }).catch(error => { if (this.cache.get(key) === entry) this.report(error); });
    return '';
  }

  private async read(file: vscode.Uri) {
    try { return await this.api.workspace.fs.readFile(file); }
    catch (error) {
      if ((error as vscode.FileSystemError).code !== 'FileNotFound') throw error;
    }
  }
  private async validate(bytes: Uint8Array) {
    let source: string;
    try { source = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { throw Error(this.label('请使用 UTF-8 编码的 .sty 文件。', 'Use a UTF-8 .sty file.')); }
    if (source.trim()) {
      const { validatePreamble } = await import('../../core/markdown/mathSequence');
      const error = validatePreamble(source);
      if (error) throw Error(error);
    }
    return source;
  }
  private requireSaved(file: vscode.Uri) {
    if (this.api.workspace.textDocuments.some(doc => doc.uri.toString() === file.toString() && doc.isDirty))
      throw Error(this.label('请先保存文件。', 'Save the file first. ') + file.fsPath);
  }
  private requireSty(file: vscode.Uri) {
    if (!/\.sty$/i.test(file.path)) throw Error(this.label('请选择 .sty 文件。', 'Choose a .sty file.'));
  }
  private async run(action: typeof actions[number], active?: vscode.Uri) {
    const { workspace, window } = this.api;
    if (!workspace.isTrusted) throw Error(this.label('需要受信任的工作区。', 'A trusted workspace is required.'));
    const folders = workspace.workspaceFolders;
    if (!folders?.length) throw Error(this.label('请先打开工作区文件夹。', 'Open a workspace folder first.'));
    const folder = (active && workspace.getWorkspaceFolder(active)) ??
      (folders.length === 1 ? folders[0] : await window.showWorkspaceFolderPick());
    if (!folder) return;
    const key = folder.uri.toString();
    if (this.busy.has(key)) throw Error(this.label('正在处理数学宏。', 'A math macro operation is in progress.'));
    this.busy.add(key);
    try {
      const file = this.file(folder);
      if (action === 'open') {
        await this.write(file, new Uint8Array(), true);
        await window.showTextDocument(file);
        return;
      }
      const input = action === 'import' ? (await window.showOpenDialog({
        defaultUri: folder.uri, filters, canSelectMany: false,
        title: this.label('导入工作区数学宏', 'Import Workspace Math Macros'),
      }))?.[0] : file;
      if (!input) return;
      this.requireSty(input);
      this.requireSaved(input);
      const bytes = await this.read(input);
      if (!bytes) throw Error(this.label('未找到数学宏文件。请先打开或导入。', 'Open or import a math macro file first.'));
      const source = await this.validate(bytes);
      if (action === 'export') {
        const target = await window.showSaveDialog({
          defaultUri: this.api.Uri.joinPath(folder.uri, 'preamble.sty'), filters,
          title: this.label('导出工作区数学宏', 'Export Workspace Math Macros'),
        });
        if (target) await this.write(target, bytes);
        return;
      }
      if (action === 'import' && !await this.write(file, bytes)) return;
      this.cache.set(key, { source });
      this.changed(key);
      void window.showInformationMessage(action === 'import'
        ? this.label('已导入数学宏。', 'Math macros imported.')
        : this.label('已重新加载数学宏。', 'Math macros reloaded.'));
    } finally { this.busy.delete(key); }
  }

  private async write(file: vscode.Uri, bytes: Uint8Array, createOnly = false) {
    const { workspace: { fs }, window, Uri } = this.api;
    this.requireSty(file);
    const previous = await this.read(file);
    if (createOnly && previous) return true;
    this.requireSaved(file);
    const directory = Uri.joinPath(file, '..');
    if (previous) {
      if (Buffer.compare(previous, bytes) === 0) return true;
      const backup = file.with({ path: file.path.slice(0, -4) + '-' + Date.now() + '.sty' });
      const replace = this.label('备份并覆盖', 'Back Up and Replace');
      const detail = this.label('备份位置 ', 'Backup location ') + backup.fsPath;
      if (await window.showWarningMessage(this.label('覆盖 ', 'Replace ') + file.fsPath + '?', { modal: true, detail }, replace) !== replace) return false;
      await fs.copy(file, backup, { overwrite: false });
    } else await fs.createDirectory(directory);

    const temp = Uri.joinPath(directory, '.paraflow-' + randomUUID() + '.tmp');
    try {
      await fs.writeFile(temp, bytes);
      if (previous && Buffer.compare(previous, await fs.readFile(file)) !== 0)
        throw Error(this.label('文件已更改，请重试。', 'The file changed. Try again.'));
      this.requireSaved(file);
      await fs.rename(temp, file, { overwrite: !!previous });
      return true;
    } catch (error) {
      await fs.delete(temp).then(undefined, () => {});
      throw error;
    }
  }
}
