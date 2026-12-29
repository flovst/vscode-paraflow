import * as vscode from 'vscode';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { posix } from 'node:path';
import { maxThemeSize, unpackTheme, type ThemeInfo } from './theme-package';

const index = 'themePackages';
const filters = { 'ParaFlow ZIP': ['zip'] };
export class ThemeLibrary {
  private readonly folder: vscode.Uri;
  private cache?: { id: string; css: string };
  constructor(private readonly context: vscode.ExtensionContext) {
    this.folder = vscode.Uri.joinPath(context.globalStorageUri, 'themes');
  }

  get list() { return this.context.globalState.get<ThemeInfo[]>(index, []); }
  find(id: unknown) { return this.list.find(item => item.id === id); }

  private path(id: string) { return vscode.Uri.joinPath(this.folder, id.split(':')[0] + '.zip'); }

  async pick() {
    const [uri] = await vscode.window.showOpenDialog({ canSelectMany: false, filters }) ?? [];
    if (uri) return this.install(uri);
  }

  async install(uri: vscode.Uri) {
    if ((await vscode.workspace.fs.stat(uri)).size > maxThemeSize) throw Error('Theme exceeds 64 MiB.');
    const bytes = await vscode.workspace.fs.readFile(uri);
    const id = createHash('sha256').update(bytes).digest('hex').slice(0, 20);
    const { themes, css } = unpackTheme(bytes, posix.basename(uri.path).replace(/\.zip$/i, ''));
    const items = themes.map((info, index) => ({ ...info, id: index ? id + ':' + index : id }));
    await vscode.workspace.fs.createDirectory(this.folder);
    await vscode.workspace.fs.writeFile(this.path(id), bytes);
    await this.context.globalState.update(index, [...this.list.filter(t => t.id.split(':')[0] !== id), ...items]);
    this.cache = { id, css };
    return items[0];
  }

  async css(item: ThemeInfo) {
    if (this.cache?.id === item.id) return this.cache.css;
    const { css } = unpackTheme(await vscode.workspace.fs.readFile(this.path(item.id)), item.name, Number(item.id.split(':')[1] ?? 0));
    this.cache = { id: item.id, css };
    return css;
  }

  async export(item: ThemeInfo, destination?: vscode.Uri) {
    const name = item.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-') + '.zip';
    const uri = destination ?? await vscode.window.showSaveDialog({ filters,
      defaultUri: vscode.Uri.joinPath(vscode.Uri.file(homedir()), name) });
    if (uri) await vscode.workspace.fs.writeFile(uri, await vscode.workspace.fs.readFile(this.path(item.id)));
  }
}
