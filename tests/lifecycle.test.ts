import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needsSettledSave, prepareCommand, RecoveryGuard } from '../src/shared/lifecycle';

test('host command waits for asynchronous input commit before synchronization', async () => {
  const order: string[] = [];
  let release!: () => void;
  const input = new Promise<void>(resolve => release = resolve);
  const task = prepareCommand(async () => { await input; order.push('committed'); }, async () => { order.push('settled'); return true; }, () => { order.push('command'); });
  await Promise.resolve();
  assert.deepEqual(order, []);
  release(); await task;
  assert.deepEqual(order, ['committed', 'settled', 'command']);
});
test('conflicts and failed input handoff prevent host commands', async () => {
  let invoked = false;
  await prepareCommand(() => {}, async () => false, () => { invoked = true; });
  await assert.rejects(prepareCommand(async () => { throw Error('handoff'); }, async () => true, () => { invoked = true; }));
  assert.equal(invoked, false);
});
test('an earlier save can clear dirty while the next focus edit is still unsaved', () => {
  const doc = { version: 8, isClosed: false, isDirty: false };
  assert.ok(needsSettledSave(doc, 8, 8));
  assert.ok(!needsSettledSave(doc, 8, 7));
  assert.ok(!needsSettledSave(doc, 8, undefined));
  doc.isDirty = true;
  assert.ok(needsSettledSave(doc, 8, undefined));
  assert.ok(!needsSettledSave(doc, 7, 7));
  assert.ok(!needsSettledSave({ ...doc, isClosed: true }, 8, 8));
});
test('reload needs a successful receipt for the exact latest draft', () => {
  const guard = new RecoveryGuard();
  const first = guard.begin('draft');
  assert.equal(guard.canReload('draft'), false);
  guard.acknowledge('unknown');
  assert.equal(guard.canReload('draft'), false);
  const second = guard.begin('new draft');
  guard.acknowledge(first.id);
  assert.equal(guard.canReload('new draft'), false);
  guard.acknowledge(second.id);
  assert.equal(guard.canReload('new draft'), true);
  assert.equal(guard.canReload('changed again'), false);
  guard.reset();
  assert.equal(guard.canReload('new draft'), false);
});
