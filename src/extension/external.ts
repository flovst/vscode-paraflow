import * as vscode from 'vscode';
import { writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename } from 'node:path';

const zh = vscode.env.language.startsWith('zh');
const label = (cn: string, en: string) => zh ? cn : en;

export async function openMarkdown(document: vscode.TextDocument, copy: boolean,
  flush: () => Promise<void>, open = vscode.env.openExternal,
  choose = vscode.window.showSaveDialog, external?: import('./remote-external').ExternalEditors) {
  const original = document.uri;
  const ssh = !copy && external && original.scheme === 'vscode-remote' && vscode.env.remoteName === 'ssh-remote';
  if (!copy && ((!ssh && original.scheme !== 'file') || document.isUntitled))
    throw Error(label('请使用“导出并打开本地 Markdown 副本”。','Use Export Local Markdown Copy and Open.'));
  let target = original;
  if (copy) {
    const name = basename(original.path).replace(/\.(md|markdown)$/i,'');
    const chosen = await choose({
      title: label('导出独立副本，不回写原文或复制附件','Export a standalone copy without attachments or write-back'),
      defaultUri: vscode.Uri.file(homedir() + '/' + name + '-copy.md'),
      filters: { Markdown: ['md','markdown'] },
    });
    if (!chosen) return;
    target = chosen;
  }
  if ((!ssh && target.scheme !== 'file') || !/\.(md|markdown)$/i.test(target.path))
    throw Error(label('请选择本机 Markdown 文件。','Choose a local Markdown file.'));
  await flush();
  if (document.isClosed) throw Error('Document closed.');
  if (copy) {
    try {
      await writeFile(target.fsPath, document.getText(), {encoding:'utf8',flag:'wx'});
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST')
        throw Error(label('副本需要新文件名，目标已经存在。','Choose a new file name. The target already exists.'));
      throw error;
    }
  } else {
    if (document.isDirty && !await document.save()) throw Error(label('保存失败。','Save failed.'));
    if (document.isClosed || document.isDirty || document.uri.toString() !== original.toString())
      throw Error(label('文档已变化，请重试。','Document changed. Try again.'));
  }
  if (ssh) return external.open(document, open);
  if (!await open(target)) throw Error(label('系统未能打开文件。','The default application could not open the file.'));
}
