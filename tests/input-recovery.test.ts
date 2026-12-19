import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { InputRecoveryQueue, validCheckpoint, type InputCheckpoint } from '../src/shared/input-recovery';

const checkpoint: InputCheckpoint = { id: 'first', source: 'before', text: 'ni', surface: 'beforeni', anchor: 6, head: 6 };
test('input recovery validates offsets and safe identifiers', () => {
  assert.equal(validCheckpoint(checkpoint), true);
  assert.equal(validCheckpoint({ ...checkpoint, id: '../escape' }), false);
  assert.equal(validCheckpoint({ ...checkpoint, head: 7 }), false);
});
test('slow writes finish before a commit clears the recovery copy; unrelated ids remain', async () => {
  const files = new Map<string, InputCheckpoint>();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const queue = new InputRecoveryQueue(async c => { await gate; files.set(c.id, c); }, async id => { files.delete(id); });
  const save = queue.save(checkpoint);
  const clear = queue.committed(['first', 'unknown']);
  const other = queue.save({ ...checkpoint, id: 'interrupted' });
  release();
  await Promise.all([save, clear, other]);
  assert.deepEqual([...files.keys()], ['interrupted']);
});
test('failed persistence is reported and later writes can recover', async () => {
  let fail = true;
  const files = new Map<string, InputCheckpoint>();
  const queue = new InputRecoveryQueue(async c => { if (fail) throw Error('disk full'); files.set(c.id, c); }, async id => { files.delete(id); });
  await assert.rejects(queue.save(checkpoint), /disk full/);
  fail = false;
  await queue.save({ ...checkpoint, text: '你好' });
  assert.equal(files.get('first')?.text, '你好');
});
