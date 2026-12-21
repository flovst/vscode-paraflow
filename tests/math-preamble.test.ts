import { test } from 'node:test';
import assert from 'node:assert/strict';
import { posix } from 'node:path';
import { setImmediate as tick } from 'node:timers/promises';
import type * as vscode from 'vscode';
import { MathPreambles } from '../src/extension/math-preamble';

function uri(path: string): vscode.Uri {
  return { path, fsPath: path, toString: () => 'mem:' + path, with: (value: { path: string }) => uri(value.path) } as vscode.Uri;
}
const first = '/first/.vscode/paraflow/preamble.sty';
const second = '/second/.vscode/paraflow/preamble.sty';
const old = '\\newcommand{\\oldmacro}{a}';
const next = '\\newcommand{\\nextmacro}{b}';

function setup() {
  const files = new Map<string, Uint8Array>();
  const commands = new Map<string, () => Promise<void>>();
  const errors: string[] = [], changes: (string | undefined)[] = [], opened: string[] = [], reads: string[] = [];
  const folders = [{ uri: uri('/first') }, { uri: uri('/second') }];
  const ui = {
    active: uri('/first/note.md') as vscode.Uri | undefined,
    input: undefined as vscode.Uri | undefined, output: undefined as vscode.Uri | undefined,
    pick: undefined as typeof folders[number] | undefined,
    approve: () => true,
  };
  let grant!: () => void;
  let change!: (event: { removed: typeof folders }) => void;
  const workspace = {
    isTrusted: true, workspaceFolders: folders,
    getWorkspaceFolder: (doc: vscode.Uri) => folders.find(folder => doc.path.startsWith(folder.uri.path + '/')),
    onDidGrantWorkspaceTrust(callback: typeof grant) { grant = callback; },
    onDidChangeWorkspaceFolders(callback: typeof change) { change = callback; },
    textDocuments: [] as { uri: vscode.Uri; isDirty: boolean }[],
    fs: {
      async readFile(file: vscode.Uri) {
        reads.push(file.path);
        const bytes = files.get(file.path);
        if (!bytes) throw Object.assign(Error(file.path), { code: 'FileNotFound' });
        return bytes;
      },
      async createDirectory() {},
      async writeFile(file: vscode.Uri, bytes: Uint8Array) { files.set(file.path, bytes); },
      async copy(file: vscode.Uri, target: vscode.Uri, options: { overwrite: boolean }) {
        if (!options.overwrite && files.has(target.path)) throw Error('FileExists');
        files.set(target.path, files.get(file.path)!);
      },
      async rename(file: vscode.Uri, target: vscode.Uri, options: { overwrite: boolean }) {
        await this.copy(file, target, options);
        files.delete(file.path);
      },
      async delete(file: vscode.Uri) { files.delete(file.path); },
    },
  };
  const api = {
    workspace, env: { language: 'en' },
    Uri: { joinPath: (base: vscode.Uri, ...parts: string[]) => uri(posix.join(base.path, ...parts)) },
    commands: { registerCommand: (name: string, command: () => Promise<void>) => commands.set(name, command) },
    window: {
      showWorkspaceFolderPick: () => ui.pick,
      showTextDocument: (file: vscode.Uri) => opened.push(file.path),
      showOpenDialog: () => ui.input && [ui.input], showSaveDialog: () => ui.output,
      showWarningMessage: (_: string, options: { modal: boolean }, replace: string) => options.modal && ui.approve() ? replace : undefined,
      showErrorMessage: (message: string) => errors.push(message), showInformationMessage() {},
    },
  };
  const preambles = new MathPreambles(api as unknown as typeof vscode, key => changes.push(key));
  preambles.register({ subscriptions: [] } as unknown as vscode.ExtensionContext, () => ui.active);
  const run = (verb: string) => commands.get('paraflow.' + verb + 'MathPreamble')!();
  const source = (path = '/first/note.md') => preambles.source(uri(path));
  return { ui, files, workspace, reads, errors, changes, opened, run, source, grant, change };
}

test('only trusted documents load macros, once per workspace folder, without creating files', async () => {
  const h = setup();
  h.files.set(first, Buffer.from(old));
  h.workspace.isTrusted = false;
  assert.equal(h.source(), '');
  await h.run('open');
  assert.deepEqual(h.reads, []);
  assert.match(h.errors.pop()!, /trusted/);
  h.workspace.isTrusted = true;
  h.grant();
  assert.equal(h.source('/outside/note.md'), '');
  assert.equal(h.source(), '');
  assert.equal(h.source('/first/another.md'), '');
  assert.equal(h.source('/second/note.md'), '');
  await tick();
  assert.equal(h.source(), old);
  assert.equal(h.source('/second/note.md'), '');
  assert.deepEqual(h.reads, [first, second]);
  assert.deepEqual(h.changes, [undefined, 'mem:/first']);
  assert.deepEqual([...h.files.keys()], [first]);
  assert.deepEqual(h.errors, []);
  h.change({ removed: [h.workspace.workspaceFolders[0]] });
  h.files.delete(first);
  assert.equal(h.source(), '');
});

test('open targets the chosen folder and never truncates an existing preamble', async () => {
  const h = setup();
  h.ui.active = undefined;
  await h.run('open');
  assert.equal(h.files.size, 0);
  h.ui.pick = h.workspace.workspaceFolders[1];
  await h.run('open');
  assert.equal(h.files.get(second)?.length, 0);
  h.files.set(second, Buffer.from(next));
  await h.run('open');
  assert.deepEqual(h.opened, [second, second]);
  assert.equal(h.files.get(second)?.toString(), next);
});

test('reload and import reject invalid UTF-8, non-definitions, missing or dirty files without replacing good macros', async () => {
  const h = setup();
  h.files.set(first, Buffer.from(old));
  await h.run('reload');
  h.ui.input = uri('/incoming.sty');
  for (const invalid of [Buffer.from([0xc0, 0x80]), Buffer.from('\0'), Buffer.from('x + y')]) {
    h.files.set(h.ui.input.path, invalid);
    await h.run('import');
    assert.equal(h.files.get(first)?.toString(), old);
  }
  h.workspace.textDocuments.push({ uri: uri(first), isDirty: true });
  h.files.set(h.ui.input.path, Buffer.from(next));
  await h.run('import');
  assert.equal(h.files.get(first)?.toString(), old);
  h.workspace.textDocuments.length = 0;
  h.files.set(first, Buffer.from('x + y'));
  await h.run('reload');
  h.files.delete(first);
  await h.run('reload');
  assert.equal(h.source(), old);
  assert.equal(h.errors.length, 6);
  assert.deepEqual(h.changes, ['mem:/first']);
});

test('import and export preserve original bytes, confirm changes and back up replaced content', async () => {
  const h = setup();
  const bytes = Buffer.from('\ufeff' + next + '\r\n');
  h.files.set(first, Buffer.from(old));
  h.files.set('/new.sty', bytes);
  h.ui.input = uri('/new.sty');
  h.ui.approve = () => false;
  await h.run('import');
  assert.equal(h.files.size, 2);
  assert.equal(h.files.get(first)?.toString(), old);
  assert.deepEqual(h.changes, []);
  h.ui.approve = () => true;
  await h.run('import');
  assert.equal(h.source(), next + '\r\n');
  assert.deepEqual(h.files.get(first), bytes);
  const backup = [...h.files.keys()].find(path => /\/preamble-\d+\.sty$/.test(path));
  assert.equal(h.files.get(backup!)?.toString(), old);
  h.ui.output = uri('/export.sty');
  h.files.set('/export.sty', Buffer.from('previous'));
  await h.run('export');
  assert.deepEqual(h.files.get('/export.sty'), bytes);
  assert.equal([...h.files].find(([path]) => /^\/export-\d+\.sty$/.test(path))?.[1].toString(), 'previous');
  assert.deepEqual(h.errors, []);
  assert.deepEqual(h.changes, ['mem:/first']);
});

test('a concurrent edit or failed replacement leaves the target and active macros intact', async () => {
  const h = setup();
  h.files.set(first, Buffer.from(old));
  await h.run('reload');
  h.ui.input = uri('/new.sty');
  h.files.set('/new.sty', Buffer.from(next));
  h.ui.approve = () => { h.files.set(first, Buffer.from('external edit')); return true; };
  await h.run('import');
  assert.equal(h.files.get(first)?.toString(), 'external edit');
  assert.match(h.errors.pop()!, /changed/);
  h.ui.output = uri('/other.sty');
  h.files.set(first, Buffer.from(old));
  h.workspace.fs.rename = async () => { throw Error('write failed'); };
  await h.run('export');
  assert.match(h.errors.pop()!, /write failed/);
  assert.equal(h.files.has('/other.sty'), false);
  assert.equal([...h.files.keys()].some(key => key.endsWith('.tmp')), false);
  assert.equal(h.source(), old);
});

test('only successful manual changes supersede a pending startup read', async () => {
  for (const outcome of ['reload', 'import', 'cancel', 'invalid']) {
    const h = setup();
    const { readFile } = h.workspace.fs;
    let finish!: (bytes: Uint8Array) => void;
    h.workspace.fs.readFile = () => new Promise(resolve => { finish = resolve; });
    h.source();
    h.workspace.fs.readFile = readFile;
    h.files.set(first, Buffer.from(outcome === 'invalid' ? 'invalid' : next));
    if (outcome === 'import') {
      h.files.set(first, Buffer.from(old));
      h.ui.input = uri('/new.sty');
      h.files.set('/new.sty', Buffer.from(next));
    }
    await h.run(outcome === 'cancel' || outcome === 'import' ? 'import' : 'reload');
    finish(Buffer.from(old));
    await tick();
    assert.equal(h.source(), outcome === 'reload' || outcome === 'import' ? next : old, outcome);
    assert.deepEqual(h.changes, ['mem:/first']);
  }
});
