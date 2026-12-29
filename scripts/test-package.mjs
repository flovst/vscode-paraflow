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
const installedManifest = JSON.parse(await read('package.json', 'utf8'));
assert.equal(installedManifest.enabledApiProposals, undefined, 'the release VSIX uses the stable API');
assert.deepEqual(await read(manifest.icon), await fs.readFile(manifest.icon));
const assets = 'docs/features/assets/';
for (const [file, lang] of [['README.md', 'en'], ['README.zh.md', 'zh']]) {
  const overview = await read(file, 'utf8');
  const url = (kind, name) => (lang === 'en' ? `${manifest.homepage}/${kind}/main/` : '') + assets + name;
  const demo = url('raw', 'videos/demo.gif');
  const screenshot = url('raw', `images/paraflow-${lang}.png`);
  assert.ok(overview.includes(`](${demo})`) && overview.indexOf(screenshot) > overview.indexOf(demo), file + ' demo and screenshot');
  assert.ok(overview.includes(`](${url('blob', 'videos/demo.mp4')})`), file + ' full video');
  assert.doesNotMatch(overview, /<video\b|github\.com\/user-attachments\//);
  for (const name of ['videos/demo.gif', 'videos/demo.mp4', `images/paraflow-${lang}.png`])
    assert.ok((await fs.stat(assets + name)).size, name);
}
// Each localized guide must use the same recording for its preview and full video.
for (const folder of ['EN', 'zh-CN']) {
  const guides = 'docs/features/' + folder;
  const pages = await Promise.all((await fs.readdir(guides)).filter(f => f.endsWith('.md'))
    .map(f => fs.readFile(path.join(guides, f), 'utf8')));
  for await (const gif of fs.glob('videos/*/*.gif', { cwd: assets })) {
    const clip = '../assets/' + gif.replaceAll('\\', '/').slice(0, -4);
    assert.ok(pages.some(page => page.includes(`](${clip}.gif)`) && page.includes(`](${clip}.mp4)`)), folder + ' ' + clip);
    assert.ok((await fs.stat(assets + gif.replace(/\.gif$/, '.mp4'))).size, gif);
  }
}
for (const theme of ['github','newsprint','night','pixyll','whitey'])
  await read('dist/themes/'+theme+'/theme.json');
const fonts = await read('dist/themes/fonts.css', 'utf8');
assert.match(fonts, /\.woff/);
for (const [, font] of fonts.matchAll(/url\(["']?([^"')]+\.woff2?)/g))
  assert.ok((await read('dist/themes/' + font)).length, font);
await read('dist/themes/NOTICE.txt');
for (const format of ['mermaid', 'graphviz', 'echarts', 'abc', 'mathjax']) await read('dist/' + format + '.js');
process.env.PARAFLOW_EXTENSIONS_DIR = extensions;
await import('./test-host.mjs');
