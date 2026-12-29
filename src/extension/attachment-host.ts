import * as vscode from 'vscode';
import { checkWorkspacePath } from './workspace-path';
import { posix } from 'node:path';
import { randomUUID } from 'node:crypto';
import { attachmentDirectory, defaults, dedicatedFolders, movedPath, moveWithRollback, relink, reserveFolder, within, type PathMove } from './attachment-paths';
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

interface LinkEdit {
  doc: vscode.TextDocument;
  version: number;
  dirty: boolean;
  before: string;
  after: string;
}

async function writeLinks(changes: LinkEdit[]) {
  if (!changes.length) return;
  const edit = new vscode.WorkspaceEdit();
  for (const { doc, version, before, after } of changes) {
    if (doc.isClosed || doc.version !== version) throw Error('Note changed during attachment move: ' + doc.uri.path);
    edit.replace(doc.uri, new vscode.Range(doc.positionAt(0), doc.positionAt(before.length)), after);
  }
  // Keep file operations out of this text-only edit. VS Code applies all text edits atomically.
  if (!await workspace.applyEdit(edit)) throw Error('Could not update attachment links.');
  try {
    for (const { doc, dirty, after } of changes) {
      if (!dirty && doc.isDirty && doc.getText() === after && !await doc.save())
        throw Error('Could not save attachment links: ' + doc.uri.path);
    }
  } catch (error) {
    const undo = new vscode.WorkspaceEdit();
    for (const { doc, after, before } of changes) {
      if (doc.isClosed || doc.getText() !== after) continue;
      undo.replace(doc.uri, new vscode.Range(doc.positionAt(0), doc.positionAt(after.length)), before);
    }
    if (await workspace.applyEdit(undo)) {
      for (const { doc, dirty, before } of changes)
        if (!dirty && doc.isDirty && doc.getText() === before) await doc.save();
    }
    throw error;
  }
}

// File search can return /d:/ while rename events and the root use /D:/.
function inRoot(root: vscode.Uri, uri: vscode.Uri) {
  return posix.join(root.path, workspace.asRelativePath(uri, false).replaceAll('\\', '/'));
}

const markdown = /\.(md|markdown)$/i;
const excluded = /(?:^|\/)(?:\.git|\.vscode|node_modules)\//;
async function moveAttachments(root: vscode.Uri, moves: PathMove[]) {
  const at = (path: string) => root.with({ path });
  const sameRoot = (uri: vscode.Uri) => workspace.getWorkspaceFolder(uri)?.uri.toString() === root.toString();
  const folders: PathMove[] = [], reserved = new Set<string>();
  const notes = new Map<string, vscode.Uri>();
  const userFolders: PathMove[] = [];
  for (const { from, to } of moves) {
    const uri = at(to);
    const info = await stat(uri);
    if (info?.type === vscode.FileType.Directory) { userFolders.push({ from, to }); continue; }
    if (info?.type !== vscode.FileType.File || !markdown.test(from) || !markdown.test(to)) continue;
    notes.set(to, uri);
    const layout = { ...attachmentLayout(at(from)), root: root.path };
    const doc = await workspace.openTextDocument(uri);
    for (const [source, target] of dedicatedFolders(doc.getText(), from, to, layout)) {
      if (movedPath(source, moves) !== source || folders.some(f => f.from === source)) continue;
      if (!within(root.path, source) || !sameRoot(at(source)) || !sameRoot(at(target)) ||
          within(source, from) || within(source, to) || within(source, target) || within(target, source) ||
          excluded.test(posix.relative(root.path, source) + '/')) throw Error('Invalid attachment move: ' + source);
      if ((await stat(at(source)))?.type !== vscode.FileType.Directory) continue;
      if (uri.scheme === 'file' && process.platform === 'win32' && source.toLowerCase() === target.toLowerCase()) continue;
      const destination = await reserveFolder(target, reserved, async path => !!await stat(at(path)));
      if (source !== destination) folders.push({ from: source, to: destination });
    }
  }
  const moved = [...folders, ...userFolders].sort((a, b) => b.from.length - a.from.length);
  const previous = moves.map(({ from, to }) => ({ from: to, to: from })).sort((a, b) => b.from.length - a.from.length);
  if (moved.length) {
    const pattern = new vscode.RelativePattern(root, '**/*.{[mM][dD],[mM][aA][rR][kK][dD][oO][wW][nN]}');
    const files = await workspace.findFiles(pattern, '{**/.git/**,**/.vscode/**,**/node_modules/**}');

    for (const uri of files) if (sameRoot(uri)) {
      const path = inRoot(root, uri);
      notes.set(path, at(path));
    }
  }
  if (!notes.size) return;
  const changes: LinkEdit[] = [];
  const open = new Map(workspace.textDocuments.map(d => [d.uri.toString(), d]));
  const candidates = [...notes.values()];
  const markers = moved.map(m => posix.basename(m.from));
  async function prepare(uri: vscode.Uri) {
    const before = movedPath(uri.path, previous);
    const rewrite = (source: string) => relink(source, before, uri.path, moved, root.path);
    let doc = open.get(uri.toString());
    if (!doc) {
      // Don't load an entire workspace into editor memory to update a handful of backlinks.
      const text = Buffer.from(await workspace.fs.readFile(uri)).toString('utf8');
      if (before === uri.path && !text.includes('%') && !markers.some(marker => text.includes(marker))) return;
      if (rewrite(text) === text) return;
      doc = await workspace.openTextDocument(uri);
    }
    const text = doc.getText(), after = rewrite(text);

    if (text !== after) {
      await checkWorkspacePath(root, uri);
      changes.push({ doc, before: text, after, dirty: doc.isDirty, version: doc.version });
    }
  }
  for (let i = 0; i < candidates.length; i += 8) await Promise.all(candidates.slice(i, i + 8).map(prepare));
  await moveWithRollback(folders, async (from, to) => {
    await Promise.all([checkWorkspacePath(root, at(from)), checkWorkspacePath(root, at(to))]);
    await workspace.fs.createDirectory(at(posix.dirname(to)));
    await workspace.fs.rename(at(from), at(to), { overwrite: false });
  }, () => writeLinks(changes));
}

export function watchAttachmentMoves() {
  let pending = Promise.resolve();
  return workspace.onDidRenameFiles(event => {
    if (!workspace.isTrusted) return;
    const groups = new Map<vscode.WorkspaceFolder, PathMove[]>();
    for (const { oldUri, newUri } of event.files) {
      const root = workspace.getWorkspaceFolder(oldUri);
      if (!root || !['file', 'vscode-remote'].includes(oldUri.scheme) ||
          root.uri.toString() !== workspace.getWorkspaceFolder(newUri)?.uri.toString() ||
          [oldUri, newUri].some(uri => excluded.test(workspace.asRelativePath(uri, false).replaceAll('\\', '/') + '/'))) continue;
      const batch = groups.get(root) ?? [];
      batch.push({ from: inRoot(root.uri, oldUri), to: inRoot(root.uri, newUri) });
      groups.set(root, batch);
    }
    for (const [root, moves] of groups) {
      pending = pending.then(() => moveAttachments(root.uri, moves)).catch(error => {
        void vscode.window.showWarningMessage('ParaFlow · ' + error.message);
      });
    }
  });
}
