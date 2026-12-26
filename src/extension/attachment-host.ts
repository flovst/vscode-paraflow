import * as vscode from 'vscode';
import { posix } from 'node:path';
import { randomUUID } from 'node:crypto';
import { attachmentDirectory, defaults, relocation, replaceReferences, within } from './attachment-paths';
import { saveAttachments, storeAttachments } from './attachments';
import type { AttachmentInput } from '../shared/attachments';

const { workspace } = vscode;

export function attachmentLayout(uri: vscode.Uri) {
  const config = workspace.getConfiguration('paraflow.attachments', uri);
  const root = workspace.getWorkspaceFolder(uri)?.uri;
  return {
    directory: config.get<string>('directory', defaults.directory),
    fileName: config.get<string>('fileName', ''),
    root: uri.scheme === 'file' ? root?.fsPath : root?.path,
  };
}

export async function stat(uri: vscode.Uri) {
  try { return await workspace.fs.stat(uri); }
  catch (e) { if ((e as vscode.FileSystemError).code !== 'FileNotFound') throw e; }
}

export async function createRemoteFile(target: vscode.Uri, data: Uint8Array) {
  if (await stat(target)) return false;
  const tmp = vscode.Uri.joinPath(target, '..', '.paraflow-' + randomUUID());
  try {
    await workspace.fs.writeFile(tmp, data);
    await workspace.fs.rename(tmp, target, { overwrite: false });
    return true;
  } catch (error) {
    await workspace.fs.delete(tmp).then(undefined, () => {});
    if ((error as vscode.FileSystemError).code === 'FileExists') return false;
    throw error;
  }
}

export async function attach(uri: vscode.Uri, files: AttachmentInput[], paste: boolean) {
  const now = new Date(), layout = attachmentLayout(uri);
  if (uri.scheme === 'file') return saveAttachments(uri.fsPath, files, paste, now, layout);
  const directory = attachmentDirectory(uri.path, layout, now);
  const folder = uri.with({ path: directory, query: '', fragment: '' });
  await workspace.fs.createDirectory(folder);
  return storeAttachments(uri.path, files, paste, now, layout, directory, (leaf, data) =>
    createRemoteFile(vscode.Uri.joinPath(folder, leaf), data));
}

async function moveAttachments(before: vscode.Uri, after: vscode.Uri) {
  if (!workspace.isTrusted || !['file','vscode-remote'].includes(before.scheme) ||
      ![before,after].every(uri => /\.(md|markdown)$/i.test(uri.path))) return;
  const root = workspace.getWorkspaceFolder(before)?.uri;
  if (!root || workspace.getWorkspaceFolder(after)?.uri.toString() !== root.toString()) return;
  const layout = { ...attachmentLayout(before), root: root.path };
  attachmentDirectory(before.path, layout, new Date());
  const doc = await workspace.openTextDocument(after);
  const text = doc.getText(), version = doc.version, dirty = doc.isDirty;
  const { folders, paths } = relocation(text, before.path, after.path, layout);
  const edit = new vscode.WorkspaceEdit();
  for (const [from, to] of folders) {
    if (!within(root.path, from) || within(from, before.path) || within(from, after.path) || within(from, to) || within(to, from))
      throw Error('Invalid attachment move: ' + from);
    const src = root.with({ path: from }), dest = root.with({ path: to });
    if ((await stat(src))?.type !== vscode.FileType.Directory || await stat(dest))
      throw Error('Cannot move attachment folder: ' + from + ' → ' + to);
    edit.renameFile(src, dest, { overwrite: false });
  }
  if (paths.size) edit.replace(after, new vscode.Range(doc.positionAt(0), doc.positionAt(text.length)), replaceReferences(text, paths));
  if (!paths.size && !folders.size) return;
  if (doc.isClosed || doc.version !== version || !await workspace.applyEdit(edit)) throw Error('Could not update attachment links.');
  if (!dirty && doc.isDirty && !await doc.save()) throw Error('Could not save attachment links.');
}

export function watchAttachmentMoves() {
  return workspace.onDidRenameFiles(event => {
    for (const {oldUri, newUri} of event.files) void moveAttachments(oldUri, newUri)
      .catch(e => vscode.window.showWarningMessage('ParaFlow · ' + e.message));
  });
}
