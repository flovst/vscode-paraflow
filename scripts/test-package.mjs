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
process.env.PARAFLOW_EXTENSIONS_DIR = extensions;
await import('./test-host.mjs');
