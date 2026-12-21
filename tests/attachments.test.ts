import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { saveAttachments } from '../src/extension/attachments';
import { resolveMarkdownTarget } from '../core/preview/resourceResolver';

const data = (...bytes: number[]) => new Uint8Array(bytes).buffer;
async function fixture() {
  const vault = resolve(process.env.PARAFLOW_RUNTIME ?? '../.test-runtime', '../test-vault');
  await mkdir(vault, { recursive: true });
  const root = await mkdtemp(join(vault, 'attachment-test-'));
  const note = join(root, '实验 记录.md');
  await writeFile(note, '# Test');
  return { root, note, directory: join(root, '实验 记录.assets') };
}

test('Screenshots use local milliseconds, never overwrite and remain readable via relative Markdown paths', async () => {
  const { note, directory } = await fixture();
  const now = new Date(2026, 0, 2, 3, 4, 5, 6);
  const screenshot = { name: 'image.png', type: 'image/png', data: data(1, 2, 3) };
  const writes = await Promise.all([1, 2].map(() => saveAttachments(note, [screenshot], true, now)));
  assert.deepEqual((await readdir(directory)).sort(), ['实验 记录-20260102030405006 1.png', '实验 记录-20260102030405006.png']);
  for (const result of writes) {
    assert.deepEqual(result.errors, []);
    assert.match(result.markdown, /^!\[实验 记录-/);
    const href = result.markdown.split('](')[1].slice(0, -1);
    const resolved = resolveMarkdownTarget(href, { rootPath: '/', currentRelativePath: '实验 记录.md',
      policy: { caseSensitive: true }, absolutePath: (_, path) => '/' + path });
    assert.ok(resolved.kind === 'local');
    assert.deepEqual([...await readFile(join(directory, '..', resolved.relativePath))], [1,2,3]);
  }
});

test('Dropped files preserve names, refuse path segments and keep successful links in order', async () => {
  const { root, note, directory } = await fixture();
  const input = (name: string, v: number) => ({ name, type: '', data: data(v) });
  const result = await saveAttachments(note, [input('图.png', 1), input('../bad', 0), input('图.png', 2),
    input('文件 #2(10%).pdf', 3), input('image.png', 4), input('a\\x.png', 0)], false);
  assert.equal(result.errors.length, 2);
  const lines = result.markdown.split('\n');
  assert.equal(lines.length, 4);
  assert.ok(lines[1].includes('图%201.png'));
  assert.ok(lines[2].startsWith('[文件 #2(10%).pdf](./实验%20记录.assets/文件%20%232%2810%25%29.pdf)'));
  assert.ok(lines[3].startsWith('![image]'));
  assert.equal((await readFile(join(directory, '图.png')))[0], 1);
  assert.equal((await readFile(join(directory, '图 1.png')))[0], 2);
  assert.ok(!(await readdir(root)).includes('bad'));
  const original = await readFile(note);
  await writeFile(join(root, 'invalid.assets'), 'preserve');
  await assert.rejects(saveAttachments(join(root, 'invalid.md'), [input('x', 0)], false));
  assert.equal((await readFile(join(root, 'invalid.assets'))).toString(), 'preserve');
  assert.deepEqual(await readFile(note), original);
});
