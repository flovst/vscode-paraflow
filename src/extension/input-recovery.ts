import * as vscode from 'vscode';
import { createHash, randomBytes } from 'node:crypto';
import { InputRecoveryQueue, type InputCheckpoint } from '../shared/input-recovery';
import { positionAt } from '../shared/sync';

export class InputRecoveryFiles {
  private readonly directory: vscode.Uri;
  private readonly prefix: string;
  constructor(root: vscode.Uri, private document: vscode.Uri) {
    this.directory = vscode.Uri.joinPath(root, 'pending-input');
    this.prefix = createHash('sha256').update(document.toString()).digest('hex').slice(0, 24) + '-';
  }
  session() {
    const session = randomBytes(8).toString('hex');
    const file = (id: string) => vscode.Uri.joinPath(this.directory, `${this.prefix}${session}-${id}.txt`);
    return new InputRecoveryQueue(async checkpoint => {
      await vscode.workspace.fs.createDirectory(this.directory);
      const destination = file(checkpoint.id), temporary = destination.with({ path: destination.path + '.tmp' });
      await vscode.workspace.fs.writeFile(temporary, Buffer.from(this.format(checkpoint), 'utf8'));
      // A failed replacement leaves the previous durable copy available.
      await vscode.workspace.fs.rename(temporary, destination, { overwrite: true });
    }, async id => {
      const target = file(id);
      for (const uri of [target, target.with({ path: target.path + '.tmp' })]) {
        try { await vscode.workspace.fs.delete(uri); }
        catch (error) { if (!(error instanceof vscode.FileSystemError && error.code === 'FileNotFound')) throw error; }
      }
    });
  }
  private format(c: InputCheckpoint) {
    const p = positionAt(c.source, c.head);
    return `ParaFlow 未完成输入恢复副本\n文件：${this.document.toString()}\n记录时间：${new Date().toISOString()}\n输入开始时的源码位置（参考）：行 ${p.line + 1}，列 ${p.character + 1}\n\n以下文字可能包含未选定的拼音；请核对后复制需要的内容到原文。\n\n【待定文字】\n${c.text}\n\n【当时的输入区域】\n${c.surface}\n\n【输入开始时的源码】\n${c.source}`;
  }
  async list() {
    try {
      // Older VS Code versions log a stack trace for readDirectory on a
      // missing local folder. Most workspaces have no recovery files yet.
      if (this.directory.scheme === 'file') await vscode.workspace.fs.stat(this.directory);
      return (await vscode.workspace.fs.readDirectory(this.directory))
        .filter(([name, kind]) => kind === vscode.FileType.File && name.startsWith(this.prefix) && /\.txt(?:\.tmp)?$/.test(name))
        .map(([name]) => vscode.Uri.joinPath(this.directory, name));
    } catch (error) {
      if (error instanceof vscode.FileSystemError && error.code === 'FileNotFound') return [];
      throw error;
    }
  }
  async show() {
    const files = await this.list();
    if (!files.length) { void vscode.window.showInformationMessage('ParaFlow：此文件没有未完成输入恢复副本。'); return; }
    const items = await Promise.all(files.map(async uri => {
      const { mtime } = await vscode.workspace.fs.stat(uri);
      return { uri, mtime, label: new Date(mtime).toLocaleString(), description: uri.path.split('/').pop() };
    }));
    items.sort((a, b) => b.mtime - a.mtime);
    const selected = items.length === 1 ? items[0] : await vscode.window.showQuickPick(items, { title: 'ParaFlow · 未完成输入恢复副本' });
    if (selected) await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(selected.uri), { viewColumn: vscode.ViewColumn.Beside });
  }
}
