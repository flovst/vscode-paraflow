import * as vscode from 'vscode';
import { posix } from 'node:path';

// Reject symlinks along the path. A missing component is valid for a new destination.
export async function checkWorkspacePath(root: vscode.Uri, file: vscode.Uri) {
  const path = posix.relative(root.path, file.path);
  if (root.scheme !== file.scheme || root.authority !== file.authority || path === '..' || path.startsWith('../'))
    throw Error('Outside workspace folder: ' + file.path);
  let current = root;
  for (const segment of path.split('/')) {
    current = vscode.Uri.joinPath(current, segment);
    try {
      if ((await vscode.workspace.fs.stat(current)).type & vscode.FileType.SymbolicLink)
        throw Error('Symbolic link: ' + current.path);
    } catch (error) {
      if ((error as vscode.FileSystemError).code === 'FileNotFound') return false;
      throw error;
    }
  }
  return true;
}
