import { test } from 'node:test';
import { documentSource } from '../src/extension/document-source';
import assert from 'node:assert/strict';
import { DocumentSync, difference, mapSelection, normalize, positionAt, validateEdit, type Edit } from '../src/shared/sync';
function setup(text = 'base') {
  const sent: Edit[] = [], replaced: string[] = [];
  const client = new DocumentSync(message => sent.push(message), replace => { if (replace) replaced.push(client.text); });
  client.receive({ text, version: 1, eol: '\n' });
  return { client, sent, replaced };
}

test('native history maps the cell caret through undo and redo instead of moving after the table', () => {
  const before = '<td>中文你好</td>', after = '<td>中文你</td>';
  const caret = { anchor: before.indexOf('</td>'), head: before.indexOf('</td>') };
  const undone = mapSelection(before, after, caret);
  assert.deepEqual(undone, { anchor: after.indexOf('</td>'), head: after.indexOf('</td>') });
  assert.deepEqual(mapSelection(after, before, undone), caret);
  assert.deepEqual(mapSelection(before, before, { anchor: 2, head: 1 }), { anchor: 2, head: 1 });
});
test('host positions share one normalized snapshot per version across cursor movements', () => {
  let reads = 0;
  const doc = { version: 1, getText() { reads++; return '中😀\r\n'.repeat(20000) + this.version; } };
  const source = documentSource(doc);
  for (const offset of [0, 3, 4, 7, 63001, 100, 80001, 0, 79999])
    assert.deepEqual(documentSource(doc).positionAt(offset), positionAt(source.text, offset));
  for (let i=0; i<1000; i++) assert.equal(documentSource(doc).positionAt(80000-i*4).line,20000-i);
  assert.equal(reads, 1);
  doc.version++;
  assert.ok(documentSource(doc).text.endsWith('2'));
  assert.equal(reads, 2);
});
test('live history restores the empty list marker and paragraph without changing Source mappings', () => {
  const before = '+ before\n+ \n  + after', after = '+ before\n\n\n\n+ after';
  const marker = {anchor:11,head:11}, paragraph = {anchor:10,head:10};
  assert.deepEqual(mapSelection(after,before,paragraph,true),marker);
  assert.deepEqual(mapSelection(before,after,marker,true),paragraph);
  assert.deepEqual(mapSelection(before,after,marker),{anchor:12,head:12});
  assert.deepEqual(mapSelection(before,after,{anchor:0,head:0},true),{anchor:0,head:0});
});
test('rapid typing retains later local edits while the first commit is in flight', async () => {
  const { client, sent } = setup();
  client.edit('base你'); client.edit('base你好');
  assert.equal(sent.length, 1);
  const settled = client.settled();
  client.receive({ text: 'base你', version: 2, eol: '\n', ack: sent[0].id });
  assert.equal(client.text, 'base你好');
  assert.equal(sent.length, 2);
  assert.deepEqual({ from: sent[1].from, to: sent[1].to, insert: sent[1].insert }, { from: 5, to: 5, insert: '好' });
  client.receive({ text: 'base你好', version: 3, eol: '\n', ack: sent[1].id });
  assert.equal(await settled, true); assert.equal(client.dirty, false);
});

test('native composition produces one host edit after completion, including an older in-flight acknowledgement', async () => {
  const { client, sent } = setup();
  client.edit('base ');
  client.hold(); client.edit('base n'); client.edit('base ni');
  client.receive({ text: 'base ', version: 2, eol: '\n', ack: sent[0].id });
  assert.equal(sent.length, 1, 'acknowledging earlier typing must not flush preedit');
  let done = false;
  const waiting = client.settled().then(result => { done = result; });
  await Promise.resolve(); assert.equal(done, false);
  client.edit('base 你'); client.resume();
  assert.equal(sent.length, 2);
  assert.equal(sent[1].insert, '你');
  client.receive({ text: 'base 你', version: 3, eol: '\n', ack: sent[1].id });
  await waiting; assert.equal(done, true);
});

test('external changes during held composition still preserve the local draft', () => {
  const { client, sent } = setup();
  client.hold(); client.edit('baseni');
  client.receive({ text: 'external', version: 2, eol: '\n' });
  client.resume();
  assert.equal(client.conflict, true); assert.equal(client.text, 'baseni'); assert.equal(sent.length, 0);
});
test('external changes replace a clean view and never echo an edit', () => {
  const { client, sent, replaced } = setup();
  client.receive({ text: 'changed\r\nfile', version: 2, eol: '\r\n' });
  assert.equal(client.text, 'changed\nfile'); assert.equal(sent.length, 0);
  assert.deepEqual(replaced, ['base', 'changed\nfile']);
});
test('a concurrent writer preserves the unsent draft instead of overwriting it', async () => {
  const { client, sent } = setup();
  client.edit('my draft');
  client.receive({ text: 'other writer', version: 2, eol: '\n' });
  assert.equal(client.conflict, true); assert.equal(client.text, 'my draft');
  assert.deepEqual(client.draft(), { base: 'other writer', text: 'my draft' });
  assert.equal(await client.settled(), false); assert.equal(sent.length, 1);
  client.reload(); assert.equal(client.text, 'other writer'); assert.equal(client.conflict, false);
});
test('failed applyEdit at an unchanged version stops pending saves and preserves the draft', async () => {
  const { client, sent } = setup(); client.edit('unsaved');
  const waiting = client.settled();
  client.receive({ text: 'base', version: 1, eol: '\n', rejected: sent[0].id, error: 'read-only' });
  assert.equal(await waiting, false); assert.equal(client.text, 'unsaved'); assert.equal(client.conflict, true);
});
test('duplicate acknowledgements and old snapshots do not reset the caret or local text', () => {
  const { client, sent, replaced } = setup(); client.edit('next');
  const ack = { text: 'next', version: 2, eol: '\n' as const, ack: sent[0].id };
  client.receive(ack); client.receive(ack); client.receive({ text: 'base', version: 1, eol: '\n' });
  assert.equal(client.text, 'next'); assert.deepEqual(replaced, ['base']);
});
test('restored drafts resubmit only when their base still matches the host', () => {
  const edits: Edit[] = [];
  const restored = new DocumentSync(edit => edits.push(edit), () => {}, { base: 'old', text: 'draft' });
  restored.receive({ text: 'external', version: 8, eol: '\n' });
  assert.equal(restored.conflict, true); assert.equal(restored.text, 'draft'); assert.equal(edits.length, 0);
  const current = new DocumentSync(edit => edits.push(edit), () => {}, { base: 'old', text: 'draft' });
  current.receive({ text: 'old', version: 8, eol: '\n' }); assert.equal(edits.length, 1);
});
test('UTF-16 positions preserve BOM, emoji and CRLF boundaries', () => {
  const before = normalize('\uFEFFa😀\r\n中文\r\n');
  const after = normalize('\uFEFFa😀\r\n中文测试\r\n');
  const change = difference(before, after);
  assert.deepEqual(positionAt(before, change.from), { line: 1, character: 2 });
  assert.equal(before.slice(0, change.from) + change.insert + before.slice(change.to), after);
});
test('edit message boundary rejects malformed positions and CRLF in normalized text', () => {
  const edit = { type: 'edit', id: '1', baseVersion: 1, from: 0, to: 2, insert: 'ok' };
  assert.equal(validateEdit(edit), true);
  for (const patch of [{ from: -1 }, { to: 1.5 }, { insert: '\r\n' }, { baseVersion: NaN }, { id: 3 }]) assert.equal(validateEdit({ ...edit, ...patch }), false);
});
