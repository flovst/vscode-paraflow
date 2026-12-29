import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { Conflict, RemoteMirror, type RemoteStore } from '../src/extension/remote-mirror';
import { readAttachmentRange } from '../src/webview/attachment-range';

async function fixture(t: TestContext, text: string) {
  const vault = resolve(process.env.PARAFLOW_RUNTIME ?? '../.test-runtime', '../test-vault');
  await mkdir(vault, { recursive: true });
  const dir = await mkdtemp(join(vault, 'mirror-test-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const server = { text, reads: 0, writes: 0, inserts: 0, offline: false, assets: new Map<string, Buffer>() };
  const store: RemoteStore = {
    async stat(path) {
      if (server.offline) throw Error('offline');
      const size = server.assets.get(path)?.length;
      if (size !== undefined) return { size, mtime: 1000 + size };
    },
    async read(path) { server.reads++; return server.assets.get(path)!; },
    async update(path, data, expected) {
      if (expected.size !== server.assets.get(path)?.length) throw Error('changed');
      server.assets.set(path, Buffer.from(data));
    },
    async insert(name, bytes) {
      const path = '/repo/media/' + (++server.inserts) + '-' + name;
      server.assets.set(path, Buffer.from(bytes));
      return path;
    },
    async save(expected, next) {
      if (server.offline) throw Error('offline');
      assert.equal(server.text, expected);
      server.text = next;
      server.writes++;
    },
  };
  const make = () => new RemoteMirror(dir, '/repo', '/repo/notes/a.md', store);
  const mirror = make();
  await mirror.open(text);
  const limits = { bytes: 10, types: ['png'] };
  const download = () => mirror.download(limits, () => false);
  return { server, store, mirror, make, download, folder: dirname(mirror.file) };
}

test('External SSH mirror opens text first and downloads only referenced files in scope and within limits', async t => {
  const { server, mirror, folder, download } = await fixture(t,
    '![a](../media/p%20q.png) ![b](../media/p%20q.png) [pdf](f.pdf) ![](big.png) ![](../../escape.png) ![](https://host/a.png) `![](fake.png)`');
  server.assets.set('/repo/media/p q.png', Buffer.from('first'));
  for (const path of ['/repo/notes/f.pdf','/escape.png','/repo/notes/fake.png']) server.assets.set(path, Buffer.from('no'));
  server.assets.set('/repo/notes/big.png', Buffer.alloc(11));
  assert.equal(await readFile(mirror.file, 'utf8'), server.text);
  await mirror.sync(server.text);
  await download();
  await download();
  assert.equal(server.reads, 1);
  const file = join(folder, '../media/p q.png');
  assert.equal(await readFile(file, 'utf8'), 'first');
  await writeFile(file, 'changed');
  await mirror.sync(server.text);
  assert.equal(server.assets.get('/repo/media/p q.png')!.toString(), 'changed');
  server.assets.set('/repo/media/p q.png', Buffer.from('new'));
  await download();
  assert.equal(await readFile(file, 'utf8'), 'new');
  assert.equal(server.writes, 0);
});

test('New files are inserted once through the attachment manager, including after restarting and replacing the note', async t => {
  const { server, mirror, folder, make } = await fixture(t,'note');
  await writeFile(join(folder, 'local name.png'), 'new');
  const text = '![img](local%20name.png "title")';
  await writeFile(mirror.file + '.tmp', text);
  await rename(mirror.file + '.tmp', mirror.file);
  await mirror.sync(server.text);
  assert.equal(server.text, '![img](../media/1-local%20name.png "title")');
  const restarted = make();
  await restarted.open(server.text);
  await restarted.sync(server.text);
  assert.equal(server.inserts, 1);
  assert.equal(server.writes, 1);
  await writeFile(mirror.file, text + ' and more');
  await restarted.sync(server.text);
  assert.equal(server.text, '![img](../media/1-local%20name.png "title") and more');
});

test('Offline changes survive reopening, incoming edits refresh clean copies and conflicts preserve both versions', async t => {
  const {server, mirror, make} = await fixture(t, 'A');
  await mirror.sync(server.text = 'B');
  assert.equal(await readFile(mirror.file, 'utf8'), 'B');
  server.offline = true;
  await writeFile(mirror.file, 'C');
  await assert.rejects(mirror.sync(server.text), /offline/);
  const next = make();
  server.offline = false;
  await next.open(server.text);
  await next.sync(server.text);
  assert.equal(server.text, 'C');
  await writeFile(mirror.file, 'D');
  server.text = 'E';
  await assert.rejects(next.sync(server.text), Conflict);
  assert.equal(await readFile(mirror.file,'utf8'), 'D');
  assert.equal(server.text, 'E');
  await assert.rejects(next.sync(server.text, new Conflict('D', 'stale')), Conflict);
  await next.sync(server.text, new Conflict('D','E'));
  assert.equal(server.text, 'D');
  await writeFile(mirror.file, 'F');
  server.text = 'G';
  await next.useRemote(new Conflict('F', 'G'), server.text);
  assert.equal(await readFile(mirror.file,'utf8'), 'G');
});

test('Concurrent binary changes never silently overwrite either file', async t => {
  const {server, store, mirror, folder, download} = await fixture(t, '![](x.png)');
  server.assets.set('/repo/notes/x.png', Buffer.from('base'));
  await download();
  const read = store.read;
  store.read = async (path, size) => {
    await writeFile(join(folder, 'x.png'), 'edited');
    return read(path, size);
  };
  server.assets.set('/repo/notes/x.png', Buffer.from('changed'));
  await download();
  await assert.rejects(mirror.sync(server.text), /changed/);
  assert.equal(server.assets.get('/repo/notes/x.png')!.toString(), 'changed');
  assert.equal(await readFile(join(folder,'x.png'), 'utf8'), 'edited');
});

test('Large remote assets accept matching ranges or a complete response from an older host', async () => {
  const base = 'https://remote.example/notes/';
  const part = { url: base + 'img.bin', start: 2, end: 3, size: 5 };
  const read = (value: string, range?: string) => readAttachmentRange(part, base, async (_url, init) => {
    assert.equal(new Headers(init!.headers).get('Range'), 'bytes=2-3');
    return new Response(value, range ? { status: 206, headers: { 'Content-Range': range } } : {});
  });
  assert.equal(Buffer.from(await read('cd', 'bytes 2-3/5')).toString(), 'cd');
  await assert.rejects(read('bc', 'bytes 1-2/5'), /range/);
  await assert.rejects(read('c', 'bytes 2-3/5'), /range/);
  await assert.rejects(read('abcde'), /range/);
  await assert.rejects(readAttachmentRange({ ...part, url: 'https://elsewhere.example/' }, base), /origin/);
  const whole = await readAttachmentRange({ ...part, start: 0, end: 1 }, base, async () => new Response('abcde'));
  assert.equal(Buffer.from(whole).toString(), 'abcde');
});

test('An external save completes during a background read and resume reuses the completed file', async t => {
  const {server, store, mirror, folder, download} = await fixture(t, '![](a.png) ![](b.png)');
  for (const file of ['a.png', 'b.png']) server.assets.set('/repo/notes/' + file, Buffer.from(file));
  const read = store.read;
  store.read = async (path, size) => {
    const bytes = await read(path, size);
    assert.equal(size, bytes.length);
    if (server.reads === 1) {
      await writeFile(mirror.file, server.text + ' edit');
      await mirror.sync(server.text);
      assert.match(server.text, / edit$/);
    }
    return bytes;
  };
  await mirror.download({ bytes: 10, types: ['png'] }, () => server.reads > 0);
  assert.equal(server.reads, 1);
  assert.equal(await readFile(join(folder, 'a.png'), 'utf8'), 'a.png');
  await download();
  assert.equal(server.reads, 2);
  assert.equal(server.writes, 1);
});
