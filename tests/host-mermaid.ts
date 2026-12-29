import * as vscode from 'vscode';
import assert from 'node:assert/strict';

export async function testMermaid(api: any, root: vscode.Uri, waitFor: (f: () => boolean | Promise<boolean>, name: string) => Promise<void>) {
  let file = vscode.Uri.joinPath(root, 'Diagrams.md'), key = file.toString();
  const fence = String.fromCharCode(96).repeat(3);
  const code = 'flowchart LR\n  A[Markdown source] --> B[Live Preview]\n  A --> D[终点]\n  C[起点] --> B\n  C --> D';
  const original = ['# Diagrams', '', fence + 'mermaid', code, fence, '', 'After'].join('\n');
  const mounted = () => api.editorStatus().find((s: any) => s.uri === key && s.mounted);
  const edit = async (action: object) => JSON.parse(await api.testDocument(key, action));
  const diagram = (action = 'read') => edit({ diagram: action });
  const settings = vscode.workspace.getConfiguration('paraflow', file);
  const theme = (name?: string) => settings.update('theme', name, vscode.ConfigurationTarget.Workspace);
  const saved = settings.inspect<string>('theme')?.workspaceValue;
  const workbench = vscode.workspace.getConfiguration('workbench');
  const savedWorkbench = workbench.inspect<string>('colorTheme')?.workspaceValue;
  const setWorkbench = (name?: string) => workbench.update('colorTheme', name, vscode.ConfigurationTarget.Workspace);
  const scheme = async () => (await edit({ settings: true })).scheme;
  await vscode.workspace.fs.writeFile(file, Buffer.from(original));
  const open = async () => {
    await vscode.commands.executeCommand('vscode.openWith', file, 'paraflow.editor', { preview: false });
    await waitFor(() => api.modeStatus().uri === key && !!mounted(), 'diagram mounted');
  };
  const mode = async (command: string, name: string) => {
    await vscode.commands.executeCommand(command);
    await waitFor(() => api.modeStatus().mode === name, name);
  };
  async function check(label: string) {
    let last;
    try {
      await waitFor(async () => {
        last = await diagram();
        return last.image?.[0] > 16 && last.image[1] > 16 && last.labels?.includes(label);
      }, 'rendered label ' + label);
    } catch (error) { console.log('MERMAID LAST', last, mounted()); throw error; }
    const info = await diagram();
    assert.equal(info.shadow, false, 'generated SVG including embedded CSS has no shadow: '+label);
    assert.equal(info.arrows.length, 4);
    for (const [i, arrow] of info.arrows.entries()) {
      assert.deepEqual([arrow.width, arrow.height], [8, 8], 'compact flowchart arrowheads');
      for (const other of info.arrows.slice(0, i)) {
        assert.ok(Math.hypot(arrow.x - other.x, arrow.y - other.y) > arrow.height,
          'two arrows entering the same node have separate endpoints');
      }
    }
    assert.equal(info.inline, 0);
    assert.equal(info.frames, 1);
    return info;
  }
  try {
    await setWorkbench('Default Light Modern');
    await theme('github');
    await open();
    await waitFor(async () => await scheme() === 'light', 'GitHub follows the light workbench');
    const light = await check('起点');
    assert.equal(light.companion, false);
    assert.ok(light.diagram);
    await setWorkbench('Default Dark Modern');
    await waitFor(async () => {
      const info = await diagram();
      return info.theme === 'github' && info.diagram && info.diagram !== light.diagram;
    }, 'GitHub diagram repaints when the workbench turns dark');
    const dark = await check('终点');
    assert.equal(await scheme(), 'dark');
    await theme('night');
    await waitFor(async () => (await diagram()).theme === 'night', 'Night theme applied');
    assert.equal((await check('终点')).diagram, dark.diagram, 'Night reuses the GitHub dark diagram');
    assert.equal(dark.text, original);
    await mode('paraflow.reading', 'ReadingView');
    const reading = await check('起点');
    assert.equal(reading.diagram, dark.diagram, 'reading reuses the dark preview');
    assert.equal(reading.source, code);
    await mode('paraflow.source', 'SourceMode');
    assert.equal((await diagram()).image, null);
    await mode('paraflow.live', 'LivePreview');
    await diagram('click');
    await waitFor(async () => (await diagram()).companion, 'click reveals Mermaid code');
    const at = original.indexOf('flowchart');
    await edit({ position: at, selectionEnd: at + 9, input: 'invalid' });
    await waitFor(async () => !!(await diagram()).error, 'syntax error keeps the editor available');
    await edit({ position: at, selectionEnd: at + 7, input: 'flowchart' });
    await check('起点');
    const end = original.indexOf('终点');
    await edit({ position: end, selectionEnd: end + 2, input: '改好' });
    const changed = await check('改好');
    assert.equal(changed.companion, true);
    assert.equal(changed.text, original.replace('终点', '改好'));
    await edit({ position: 0 });
    assert.equal((await check('改好')).companion, false);
    await vscode.commands.executeCommand('workbench.action.files.save');
    await waitFor(async () => Buffer.from(await vscode.workspace.fs.readFile(file)).toString() === changed.text, 'diagram saved');
    assert.deepEqual(mounted().errors, []);
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    await waitFor(() => !mounted(), 'diagram closed');
    await open();
    await check('改好');
    assert.deepEqual(mounted().errors, []);
    console.log('MERMAID HOST PASS: light/dark, three modes, edit, recovery from errors and saved file.');
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    for (const [language, label, sample, token] of [
      ['dot', 'Graphviz', 'digraph { A -> B }', 'digraph'],
      ['echarts', 'ECharts', '{"xAxis":{"data":["A","B"]},"yAxis":{},"series":[{"type":"bar","data":[3,5]}]}', '{'],
      ['abc', 'ABC', 'X:1\nT:Exercise\nM:4/4\nL:1/4\nK:C\nC D E F|', 'K:'],
    ]) {
      file = vscode.Uri.joinPath(root, language + '-preview.md');
      key = file.toString();
      const text = ['# ' + label, '', fence + language, sample, fence, '', 'End'].join('\n');
      await vscode.workspace.fs.writeFile(file, Buffer.from(text));
      await open();
      const rendered = async () => {
        let info;
        try {
          await waitFor(async () => {
            info = await diagram();
            return info.alt === label && info.image?.[0] > 16 && info.image[1] > 16;
          }, label + ' image');
        } catch (error) { console.log('DIAGRAM LAST', label, info, mounted()); throw error; }
        assert.equal((await diagram()).frames, 1, 'only the requested renderer is loaded');
      };
      await rendered();
      await mode('paraflow.reading', 'ReadingView');
      await rendered();
      assert.equal((await diagram()).source, sample);
      await mode('paraflow.source', 'SourceMode');
      assert.equal((await diagram()).image, null);
      await mode('paraflow.live', 'LivePreview');
      await diagram('click');
      await waitFor(async () => (await diagram()).companion, label + ' click to edit');
      const index = text.indexOf(token, text.indexOf(sample));
      await edit({ position: index, selectionEnd: index + token.length, input: '!' });
      await waitFor(async () => !!(await diagram()).error?.includes(label), label + ' shows a syntax error');
      await edit({ position: index, selectionEnd: index + 1, input: token });
      await rendered();
      await edit({ position: 0 });
      await rendered();
      assert.equal((await diagram()).text, text);
      assert.deepEqual(mounted().errors, []);
      await vscode.commands.executeCommand('workbench.action.files.save');
      await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
      await waitFor(() => !mounted(), label + ' closed');
      assert.equal(Buffer.from(await vscode.workspace.fs.readFile(file)).toString(), text);
      console.log('DIAGRAM PASS', language);
    }
  } finally {
    await setWorkbench(savedWorkbench);
    await theme(saved);
  }
}
