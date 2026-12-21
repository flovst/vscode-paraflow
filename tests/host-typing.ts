import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';

const plain = 'This is a long English paragraph about writing. 中文段落测试编辑器的输入响应速度和文档滚动。This is followed by some extra words.\n\n';
const mixed = '## Heading\n\nOne **bold** word, some *italic* words and a [link](https://example.com). 中文输入测试。\n\n- Alpha\n- [x] Beta\n  - Example\n\n> A quote.\n\nEquation $x^2$ here.\n\n';
const table = '| A | B | C | D |\n|---|---|---|---|\n' + '| Alpha | Beta | Gamma | Delta |\n'.repeat(50) + '\n';

function median(times: number[]) {
  const sorted = times.sort((a, b) => a - b);
  return Number(sorted[Math.floor(sorted.length / 2)].toFixed(2));
}

// Optional isolated host benchmark. One host request per edit keeps initial
// parsing and transport between samples outside the Webview measurements.
export async function testTyping(api: any, root: vscode.Uri,
  waitFor: (condition: () => boolean | Promise<boolean>, label: string) => Promise<void>) {
  const prose = mixed.repeat(585) + 'A character remains.\n\n';
  const middle = prose.indexOf('word', Math.floor(prose.length / 2)) + 2;
  for (const [kind, prefix, suffix] of [
    ['mixed', mixed.repeat(585) + 'A character', ' remains.\n\n'],
    ['mixedMiddle', prose.slice(0, middle), prose.slice(middle)],
    ['table', table + 'Example', ' word.\n\n' + plain.repeat(850)],
    ['tableTab', table + 'Example', ' wo\trd.\n\n' + plain.repeat(850)],
  ]) {
    const uri = vscode.Uri.joinPath(root, 'typing-' + kind + '.md');
    const key = uri.toString(), from = prefix.length;
    await vscode.workspace.fs.writeFile(uri, Buffer.from(prefix + suffix));
    const doc = await vscode.workspace.openTextDocument(uri);
    await vscode.commands.executeCommand('vscode.openWith', uri, 'paraflow.editor', { preview: false });
    const status = () => api.editorStatus().find((s: any) => s.uri === key);
    await waitFor(() => status()?.mounted, kind + ' typing document mounted');
    const samples = [];
    let previous = '';
    for (const insert of ['a', 'ab', 'p', 'pi', 'pin', 'piny', 'pinyi', 'pinyin', '拼音']) {
      const typing = { from, to: from + previous.length, insert, prepare: !previous, table: kind.startsWith('table') };
      const sample = JSON.parse(await api.testDocument(key, { typing }));
      assert.equal(sample.caret, from + insert.length, kind + ' caret');
      assert.ok(doc.getText() === prefix + insert + suffix, kind + ' host text after ' + insert);
      if (typing.table && (typing.prepare || sample.cells !== 204 || sample.retained !== 204))
        console.log('TYPING LAYOUT', kind, insert, JSON.stringify(sample));
      if (typing.table) {
        assert.equal(sample.cells, 204, kind + ' table remains mounted');
        assert.equal(sample.retained, 204, kind + ' table content nodes retained');
        const { paragraphTop, viewportHeight } = sample.layout;
        assert.ok(paragraphTop >= 0 && paragraphTop < viewportHeight,
          kind + ' paragraph after table must remain visible after ' + insert);
      }
      samples.push(sample);
      previous = insert;
    }
    const measured = samples.slice(2);
    console.log('TYPING HOST (CM edit, not OS IME)', JSON.stringify({
      kind, units: prefix.length + suffix.length, samples: measured.length,
      dispatchMedianMs: median(measured.map(s => s.dispatch)),
      twoFramesMedianMs: median(measured.map(s => s.twoFrames)),
      hostAckMedianMs: median(measured.map(s => s.ack)),
      minRetainedCells: Math.min(...measured.map(s => s.retained)),
    }));
    assert.deepEqual(status().errors, []);
    assert.ok(await doc.save());
    assert.ok(Buffer.from(await vscode.workspace.fs.readFile(uri)).toString() === prefix + previous + suffix);
    const tab = vscode.window.tabGroups.all.flatMap(group => group.tabs)
      .find(tab => tab.input instanceof vscode.TabInputCustom && tab.input.uri.toString() === key);
    assert.ok(tab);
    await vscode.window.tabGroups.close(tab);
  }
}
