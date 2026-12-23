import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { vscodeExecutable } from './test-runtime.mjs';
const runtime = path.resolve(process.env.PARAFLOW_RUNTIME ?? '../.test-runtime');
const manifest = JSON.parse(await fs.readFile('package.json', 'utf8'));
const code = await vscodeExecutable(runtime);
const launcher = await fs.readFile(path.join(path.dirname(code), 'bin/code.cmd'), 'utf8');
const relative = launcher.match(/"%~dp0([^"\r\n]*cli\.js)"/)?.[1];
if (!relative) throw new Error('Cannot locate VS Code CLI.');
const cli = path.resolve(path.dirname(code), 'bin', relative);
// VS Code can reuse files from a previous installation of the same preview version.
const installRoot = await fs.mkdtemp(path.join(runtime, 'package-test-'));
const extensions = path.join(installRoot, 'extensions');
const installed = spawnSync(code, [cli, '--user-data-dir', path.join(installRoot, 'user-data'), '--extensions-dir', extensions, '--install-extension', path.resolve(process.env.PARAFLOW_TEST_VSIX ?? `dist/paraflow-${manifest.version}.vsix`), '--force'], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit', windowsHide: true,
});
if (installed.error) throw installed.error;
if (installed.status !== 0) throw new Error('VSIX installation failed.');
process.env.PARAFLOW_EXTENSION_PATH = path.join(extensions, `flovst.paraflow-${manifest.version}`);
// Check the installed payload, since packaging rewrites Marketplace links.
const read = (file, encoding) => fs.readFile(path.join(process.env.PARAFLOW_EXTENSION_PATH, file), encoding);
assert.deepEqual(await read(manifest.icon), await fs.readFile(manifest.icon));
for (const [file, lang] of [['README.md','en'],['README.zh.md','zh']]) {
  const overview = await read(file, 'utf8');
  assert.ok(overview.split('<video')[0].includes('paraflow-'+lang+'.png'),file+' starts with a product screenshot');
  const videos = (await fs.readFile(file,'utf8')).match(/<video\b/g)?.length;
  assert.ok(videos && overview.match(/<video\b/g)?.length === videos, file+' keeps its video demos');
  if (lang === 'en') assert.doesNotMatch(overview,/^https:\/\/github\.com\/user-attachments\/assets\//m);
}
for (const theme of ['github','newsprint','night','pixyll','whitey'])
  await read('dist/themes/'+theme+'/theme.json');
const fonts = await read('dist/themes/fonts.css', 'utf8');
assert.match(fonts, /\.woff/);
for (const [, font] of fonts.matchAll(/url\(["']?([^"')]+\.woff2?)/g))
  assert.ok((await read('dist/themes/' + font)).length, font);
await read('dist/themes/NOTICE.txt');
process.env.PARAFLOW_EXTENSIONS_DIR = extensions;
await import('./test-host.mjs');
