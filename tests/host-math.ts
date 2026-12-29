import * as vscode from 'vscode';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { MathPreambles } from '../src/extension/math-preamble';

type WaitFor = (f: () => boolean | Promise<boolean>, label: string) => Promise<void>;

// Exercise the actual filesystem provider and command handlers without
// presenting a modal file picker or overwrite prompt to the desktop user.
async function testPreambleFiles(doc: vscode.Uri, file: vscode.Uri) {
  const dir = vscode.Uri.joinPath(file, '..');
  const input = vscode.Uri.joinPath(dir, 'input.sty'), output = vscode.Uri.joinPath(dir, 'output.sty');
  const incoming = '\uFEFF\\newcommand{\\workspace}{C}\r\n';
  const read = async (uri: vscode.Uri) => Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8');
  const initial = await read(file);
  const names = async () => (await vscode.workspace.fs.readDirectory(dir)).map(([name]) => name).sort();
  await writeFile(input.fsPath, incoming, { flag: 'wx' });
  await writeFile(output.fsPath, 'original destination', { flag: 'wx' });
  const commands = new Map<string, () => Promise<void>>();
  const errors: string[] = [];
  const subscriptions: vscode.Disposable[] = [];
  let pick = false, approve = false;
  const bridge = {
    workspace: vscode.workspace, Uri: vscode.Uri, env: vscode.env,
    commands: {
      registerCommand(id: string, handler: () => Promise<void>) {
        commands.set(id, handler);
        return new vscode.Disposable(() => commands.delete(id));
      },
    },
    window: {
      showOpenDialog: () => pick ? [input] : undefined,
      showSaveDialog: () => pick ? output : undefined,
      showWarningMessage: (_: string, options: vscode.MessageOptions, replace: string) =>
        options.modal && approve ? replace : undefined,
      showErrorMessage: (message: string) => errors.push(message),
      showInformationMessage() {},
    },
  };
  const instance = new MathPreambles(bridge as unknown as typeof vscode, () => {});
  instance.register({ subscriptions } as vscode.ExtensionContext, () => doc);
  const run = async (action: string) => {
    await commands.get('paraflow.' + action + 'MathPreamble')!();
    assert.deepEqual(errors, []);
  };
  try {
    const before = await names();
    await run('reload');
    for (pick of [false, true]) {
      await run('import');
      await run('export');
      assert.deepEqual(await names(), before, 'cancel leaves no backup or temporary file');
      assert.equal(await read(file), initial);
      assert.equal(await read(output), 'original destination');
      assert.equal(instance.source(doc), initial);
    }
    approve = true;
    await run('import');
    assert.equal(instance.source(doc), incoming.slice(1));
    await run('export');
    assert.equal(await read(file), incoming);
    assert.equal(await read(output), incoming, 'BOM and CRLF survive import and export');
    const backups = (await names()).filter(name => !before.includes(name));
    assert.equal(backups.length, 2);
    assert.match(backups[0], /^output-\d+\.sty$/);
    assert.match(backups[1], /^preamble-\d+\.sty$/);
    assert.equal(await read(vscode.Uri.joinPath(dir, backups[0])), 'original destination');
    assert.equal(await read(vscode.Uri.joinPath(dir, backups[1])), initial);
    console.log('MATH FILE PASS: workspace.fs, controlled dialog responses, cancellation, backups, byte preservation');
  } finally {
    for (const subscription of subscriptions) subscription.dispose();
  }
}

async function testMathFolders(api: any, folders: readonly vscode.WorkspaceFolder[], waitFor: WaitFor) {
  if (!vscode.workspace.isTrusted) {
    console.log('MATH MULTIROOT skipped in restricted mode');
    return;
  }
  const source = 'Same macro\n\n| Left | Right | Value |\n| --- | --- | --- |\n| one | two | $\\workspace$ |';
  const macro = (value: string) => '\\newcommand{\\workspace}{' + value + '}';
  const setup = async (root: vscode.Uri, value: string) => {
    const uri = vscode.Uri.joinPath(root, 'shared-math.md');
    const preamble = vscode.Uri.joinPath(root, '.vscode', 'paraflow', 'preamble.sty');
    await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(preamble, '..'));
    await writeFile(preamble.fsPath, macro(value), { flag: 'wx' });
    await writeFile(uri.fsPath, source, { flag: 'wx' });
    const doc = await vscode.workspace.openTextDocument(uri);
    const key = uri.toString();
    const show = async () => {
      await vscode.commands.executeCommand('vscode.openWith', uri, 'paraflow.editor', { preview: false });
      await waitFor(() => api.modeStatus().uri === key &&
        api.editorStatus().some((s: any) => s.uri === key && s.mounted), 'active macro fixture ' + key);
    };
    const check = async (expected: string, reading = false) => {
      assert.equal(api.modeStatus().uri, key);
      await waitFor(async () => {
        const data = JSON.parse(await api.testDocument(key, { math: {} }));
        return data.engine === (root === folders[1].uri ? 'mathjax' : 'katex') && data.reading === reading && data.workspace === expected && data.errors === 0;
      }, 'expected ' + expected + ' in ' + key);
      assert.equal(doc.getText(), source);
      assert.equal(doc.isDirty, false);
      assert.deepEqual(api.editorStatus().find((s: any) => s.uri === key).errors, []);
      console.log('MATH ROOT', root.fsPath, reading ? 'reading' : 'live', expected);
    };
    return { key, show, check, update: (next: string) => writeFile(preamble.fsPath, macro(next)) };
  };
  const a = await setup(folders[0].uri, 'A');
  const b = await setup(folders[1].uri, 'B');
  const second = vscode.workspace.getConfiguration('paraflow.math', folders[1].uri);
  const priorEngine = second.inspect('engine')?.workspaceFolderValue;
  try {
    await second.update('engine', 'mathjax', vscode.ConfigurationTarget.WorkspaceFolder);
    await a.show();
    // The first folder was already used by the host smoke test before its macro file existed.
    await vscode.commands.executeCommand('paraflow.reloadMathPreamble');
    await a.check('A');
    await b.show();
    await b.check('B');
    await vscode.commands.executeCommand('paraflow.reading');
    await b.check('B', true);
    await a.update('C');
    await b.update('D');
    await a.show();
    await a.check('A');
    await vscode.commands.executeCommand('paraflow.reloadMathPreamble');
    await a.check('C');
    await b.show();
    await b.check('B', true);
    await vscode.commands.executeCommand('paraflow.reloadMathPreamble');
    await b.check('D', true);
    await a.show();
    await a.check('C');
    console.log('MATH MULTIROOT PASS: identical names, separate macro caches, active-folder reload in live and reading');
  } finally {
    await second.update('engine', priorEngine, vscode.ConfigurationTarget.WorkspaceFolder);
    const tabs = vscode.window.tabGroups.all.flatMap(group => group.tabs).filter(tab =>
      tab.input instanceof vscode.TabInputCustom && [a.key, b.key].includes(tab.input.uri.toString()));
    if (tabs.length) await vscode.window.tabGroups.close(tabs);
  }
}

export async function testMath(api: any, root: vscode.Uri, waitFor: WaitFor) {
  const extension = vscode.extensions.getExtension('flovst.paraflow')!;
  const group = extension.packageJSON.contributes.configuration.find((item: {id: string}) => item.id === 'paraflow.math');
  const names = ['engine', 'extendedCommands', 'documentMacros', 'numbering', 'references'];
  const mathSettings = vscode.workspace.getConfiguration('paraflow.math', root);
  assert.deepEqual(names.map(name => mathSettings.inspect(name)?.defaultValue), ['katex', true, true, 'ams', false]);
  const numbering = group.properties['paraflow.math.numbering'];
  assert.deepEqual(numbering.enum, ['none', 'ams', 'all']);
  for (const locale of ['package.nls.json', 'package.nls.zh-cn.json']) {
    const labels = JSON.parse(Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(extension.extensionUri, locale))).toString());
    for (const key of ['paraflow.group.math', ...names.map(name => 'paraflow.math.' + name + '.description'),
      ...numbering.enum.map((id: string) => 'paraflow.math.numbering.' + id)])
      assert.ok(labels[key]?.trim(), locale + ' missing ' + key);
  }
  console.log('MATH SETTINGS PASS: native defaults, numbering choices, English and Chinese labels');
  const folders = vscode.workspace.workspaceFolders;
  if (folders && folders.length > 1) return testMathFolders(api, folders, waitFor);
  const uri = vscode.Uri.joinPath(root, 'math-host.md');
  const key = uri.toString();
  const trusted = vscode.workspace.isTrusted;
  const source = [
    'Intro',
    '$\\newcommand{\\myvec}[1]{\\mathbf{#1}}$',
    'Vector $\\myvec{x}$ over $\\Q$.',
    '| Vector notation | Reference | Macro |\n| --- | --- | --- |\n| $\\myvec{x}$ | $\\eqref{power}$ | ' +
      (trusted ? '$\\workspace$' : '$A$') + ' |',
    'AfterTable',
    '$$\nx^2\\label{power}\n$$',
    'After $\\ref{power}$',
    '$$\n\\begin{equation} x = 1 \\end{equation}\n$$',
  ].join('\n\n');
  await writeFile(uri.fsPath, source, { flag: 'wx' });
  const config = vscode.workspace.getConfiguration('paraflow', uri);
  const set = (name: string, value: unknown) => config.update(name, value, vscode.ConfigurationTarget.Workspace);
  const settings = ['math.engine', 'theme', 'appearance.colorScheme', 'math.numbering', 'math.references'];
  const original = settings.map(name => config.inspect(name)?.workspaceValue);
  const doc = await vscode.workspace.openTextDocument(uri);
  const version = doc.version;
  const state = () => api.editorStatus().find((entry: any) => entry.uri === key);
  const read = async (focus?: number) => JSON.parse(await api.testDocument(key, { math: { focus } }));
  const check = async (reading: boolean, theme: string, workspace: string, engine = 'katex') => {
    let info: Awaited<ReturnType<typeof read>>;
    await waitFor(async () => {
      info = await read();
      return info.engine === engine && info.reading === reading && info.theme === theme && info.workspace === workspace;
    }, 'math mode, theme and workspace macro');
    console.log('MATH VIEW', JSON.stringify(info));
    assert.equal(info.errors, 0);
    assert.equal(info.bold, 2, 'document macro applies to prose and table');
    assert.equal(info.numbers, 2);
    assert.equal(info.mathOverflow, false, 'short numbered equations fit without horizontal scrollbars');
    assert.deepEqual(info.references, ['(1)', '1']);
    assert.ok(info.color);
    return info.color;
  };
  try {
    await set('appearance.colorScheme', 'light');
    await set('theme', 'github');
    await set('math.numbering', 'all');
    await set('math.references', true);
    await vscode.commands.executeCommand('vscode.openWith', uri, 'paraflow.editor');
    await waitFor(() => state()?.mounted, 'math host mounted');
    const preamble = vscode.Uri.joinPath(root, '.vscode', 'paraflow', 'preamble.sty');
    if (trusted) {
      await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(preamble, '..'));
      await writeFile(preamble.fsPath, '\\newcommand{\\workspace}{A}', { flag: 'wx' });
      await vscode.commands.executeCommand('paraflow.reloadMathPreamble');
    } else console.log('MATH workspace reload skipped in restricted mode');
    const light = await check(false, 'github', 'A');
    // Move once. A delayed measurement must finish without another focus or selection event.
    const tooltip = async (position: number, open: boolean) => {
      const readTip = async (move?: number) =>
        JSON.parse(await api.testDocument(key, { position: move, math: { tooltip: true } }));
      let tip = await readTip(position);
      const ready = () => open ? tip?.visible : tip === null;
      if (!ready()) await waitFor(async () => {
        tip = await readTip();
        return ready();
      }, open ? 'show inline math tooltip' : 'close inline math tooltip');
      return tip;
    };
    const tip = await tooltip(source.indexOf('$\\myvec{x}$') + 2, true);
    console.log('MATH TOOLTIP', JSON.stringify(tip));
    assert.ok(tip?.visible, 'focusing inline math opens a visible tooltip');
    assert.equal(tip.source, '\\myvec{x}');
    assert.equal(tip.revealed, tip.source);
    assert.equal(tip.rendered, 'x');
    assert.equal(tip.errors, 0);
    const [left, top, right, bottom] = tip.viewport;
    assert.ok(tip.bounds[0] >= left - 1 && tip.bounds[1] >= top - 1 &&
      tip.bounds[2] <= right + 1 && tip.bounds[3] <= bottom + 1, 'tooltip fits inside the visible editor');
    assert.equal(await tooltip(0, false), null, 'moving the caret to prose closes the math tooltip');
    await vscode.commands.executeCommand('paraflow.reading');
    await check(true, 'github', 'A');
    if (trusted) {
      await writeFile(preamble.fsPath, '\\newcommand{\\workspace}{B}');
      await vscode.commands.executeCommand('paraflow.reloadMathPreamble');
    }
    const expected = trusted ? 'B' : 'A';
    await set('theme', 'night');
    await check(true, 'night', expected);
    await set('math.numbering', 'none');
    await waitFor(async () => {
      const info = await read();
      return info.numbers === 0 && info.references[0] === '(???)' && info.references[1] === '???';
    }, 'disabling numbering clears both references');
    await set('math.numbering', 'all');
    await vscode.commands.executeCommand('paraflow.live');
    const dark = await check(false, 'night', expected);
    assert.notEqual(light, dark, 'rendered table math follows the active theme');
    await set('math.engine', 'mathjax');
    await check(false, 'night', expected, 'mathjax');
    assert.equal((await tooltip(source.indexOf('$\\myvec{x}$') + 2, true)).rendered, 'x');
    await tooltip(0, false);
    await vscode.commands.executeCommand('paraflow.reading');
    await check(true, 'night', expected, 'mathjax');
    await set('math.engine', 'katex');
    await check(true, 'night', expected);
    await vscode.commands.executeCommand('paraflow.live');
    await check(false, 'night', expected);
    const focus = source.lastIndexOf('$\\myvec{x}$') + 2;
    const layout = await read(focus);
    console.log('MATH TABLE columns, row height, following text Y', JSON.stringify(layout));
    assert.ok(layout.focused && layout.retained, 'the sibling formula keeps its DOM when the vector receives focus');
    assert.equal(layout.revealed, '$\\myvec{x}$');
    assert.equal(layout.selection.head, focus);
    assert.ok(layout.first.every((value: number, i: number) => Math.abs(value - layout.settled[i]) < 1),
      'table geometry is stable from the first animation frame');
    assert.equal(doc.version, version);
    assert.equal(doc.getText(), source);
    assert.deepEqual(state().errors, []);
    if (trusted) await testPreambleFiles(uri, preamble);
    console.log('MATH HOST PASS', JSON.stringify({ trusted, light, dark }));
  } finally {
    for (const [index, name] of settings.entries()) await set(name, original[index]);
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    if (tab?.input instanceof vscode.TabInputCustom && tab.input.uri.toString() === key)
      await vscode.window.tabGroups.close(tab);
  }
}
