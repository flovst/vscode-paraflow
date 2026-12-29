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

import { attachmentDirectory, references, dedicatedFolders, moveWithRollback, relink, reserveFolder } from '../src/extension/attachment-paths';

test('Workspace and note templates preserve the extension and escape links', async () => {
  const { root } = await fixture();
  const note = join(root, 'notes', 'My Note.md');
  await mkdir(join(root, 'notes'));
  const layout = { root, directory: '/media/{{date}}/{{noteFileName}}', fileName: '{{originalFileName}}-{{noteFileName}}' };
  const file = { name: 'a #2.jpg', type: 'image/jpeg', data: data(5) };
  const result = await saveAttachments(note, [file, file], false, new Date(2026, 1, 9), layout);
  assert.equal(result.errors.length, 0);
  assert.deepEqual(references(result.markdown).map(r => r.path),
    ['../media/20260209/My Note/a #2-My Note.jpg', '../media/20260209/My Note/a #2-My Note 1.jpg']);
  assert.equal((await readFile(join(root, 'media/20260209/My Note/a #2-My Note.jpg')))[0], 5);
  for (const directory of ['../../escape', '/.vscode', '{{bad}}']) {
    await assert.rejects(saveAttachments(note, [file], false, new Date(), { ...layout, directory }));
  }
  assert.equal(attachmentDirectory('/repo/notes/a.md', {directory: '../media', root: '/repo', fileName:''}, new Date()), '/repo/media');
});

test('Renames update managed links, preserve examples, dates, titles and shared directories', async () => {
  const text = '![a](./old.assets/a.png "title")\r\n\r\n`![b](./old.assets/b.png)`\r\n\r\n' +
    '[p]: <./old.assets/p file.pdf>\r\n\r\n<video src="./old.assets/v.mp4"></video>\r\n\r\n![[old.assets/c.png|200]]';
  const old = '/w/old.md', next = '/w/b/new.md';
  const layout = {directory:'{{noteFileName}}.assets', fileName:'', root:'/w'};
  const folders = dedicatedFolders(text, old, next, layout);
  assert.deepEqual([...folders], [['/w/old.assets','/w/b/new.assets']]);
  const moved = [{from:'/w/old.assets', to:'/w/b/new.assets'}];
  assert.equal(relink(text, old, next, moved, '/w'), text.replace('old.assets/a', 'new.assets/a')
    .replace('old.assets/p file', 'new.assets/p%20file').replace('old.assets/v', 'new.assets/v').replace('[[old.', '[[./new.'));
  const video = '<video poster="old.assets/p.png" src="old.assets/a.mp4#t=3" title="example src=demo"></video>';
  assert.equal(relink(video, old, next, moved, '/w'), video.replaceAll('old.assets/', './new.assets/'));
  const shared = '![a](./files/a.jpg)';
  assert.equal(dedicatedFolders(shared, old, next, {...layout,directory:'files'}).size, 0);
  assert.equal(relink(shared, old, next, moved, '/w'), '![a](../files/a.jpg)');
  const dated = dedicatedFolders('![x](images/20260101/old/foo.jpg)', old,'/w/new.md',
    {...layout,directory:'images/{{date}}/{{noteFileName}}'});
  assert.equal(dated.get('/w/images/20260101/old'), '/w/images/20260101/new');
  const other = '/w/other.md';
  assert.equal(relink('![图](./新名称.assets/图.png#part "title")',other,other,[{from:'/w/新名称.assets',to:'/w/sub/taken.assets 1'}],'/w'),
    '![图](./sub/taken.assets%201/图.png#part "title")');
  assert.equal(relink('![x](old.assets/s/a.png?v=2#z "A")', other, other, moved, '/w'),
    '![x](./b/new.assets/s/a.png?v=2#z "A")');
  const tree = [{from:'/w/b',to:'/w/folder/c'}];
  assert.equal(relink('![1](new.assets/1.png) [2](../files/doc.pdf)', next, '/w/folder/c/new.md', tree, '/w'),
    '![1](new.assets/1.png) [2](../../files/doc.pdf)');
  assert.equal(relink('![](b/a.png) ![](bb/no.png) ![](../outside.png)', other, other, tree, '/w'),
    '![](./folder/c/a.png) ![](bb/no.png) ![](../outside.png)');
  const reserved = new Set<string>();
  const taken = async (path: string) => path === moved[0].to;
  assert.equal(await reserveFolder(moved[0].to, reserved, taken), '/w/b/new.assets 1');
  assert.equal(await reserveFolder(moved[0].to, reserved, taken), '/w/b/new.assets 2');
  assert.equal(dedicatedFolders('![](new.assets%201/x.png)', next, old, layout).get('/w/b/new.assets 1'), '/w/old.assets');
});

test('A failed folder move or link edit restores only completed moves in reverse order', async () => {
  const folders = [{from:'a',to:'c'}, {from:'b',to:'d'}];
  const paths = new Set(['a','b','d']);
  const move = async (from:string, to:string) => {
    if (paths.has(to)) throw Error('occupied');
    assert(paths.delete(from));
    paths.add(to);
  };
  await assert.rejects(moveWithRollback(folders, move, async () => assert.fail('unexpected edit')), /occupied/);
  assert.deepEqual([...paths].sort(), ['a','b','d']);
  paths.delete('d');
  await assert.rejects(moveWithRollback(folders, move, async () => {throw Error('document changed')}), /document changed/);
  assert.deepEqual([...paths].sort(), ['a','b']);
});
