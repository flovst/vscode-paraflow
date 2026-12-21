import fs from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import { runTests } from '@vscode/test-electron';
import { vscodeExecutable } from './test-runtime.mjs';
const project = process.cwd(), runtime = path.resolve(process.env.PARAFLOW_RUNTIME ?? '../.test-runtime');
const testedExtension = process.env.PARAFLOW_EXTENSION_PATH ?? project;
const executable = await vscodeExecutable(runtime);
const testRoot = await fs.mkdtemp(path.join(runtime, 'host-test-'));
const vault = path.resolve(runtime, '../test-vault');
await fs.mkdir(vault, { recursive: true });
const testWorkspace = await fs.mkdtemp(path.join(vault, 'host-test-'));
let workspace = testWorkspace;
if (process.env.PARAFLOW_MULTI_ROOT) {
  const folders = [{ path: 'one' }, { path: 'two' }];
  await Promise.all(folders.map(folder => fs.mkdir(path.join(testWorkspace, folder.path))));
  workspace = path.join(testWorkspace, 'PF014.code-workspace');
  await fs.writeFile(workspace, JSON.stringify({ folders }));
}
if (process.env.PARAFLOW_TEST_ZOOM) {
  const user = path.join(testRoot, 'user-data', 'User');
  await fs.mkdir(user, { recursive: true });
  await fs.writeFile(path.join(user, 'settings.json'), JSON.stringify({ 'window.zoomLevel': Math.log(Number(process.env.PARAFLOW_TEST_ZOOM)) / Math.log(1.2) }));
}
if (process.env.PARAFLOW_TEST_BOUNDS) {
  const uiState = JSON.parse(process.env.PARAFLOW_TEST_BOUNDS);
  const storage = path.join(testRoot, 'user-data', 'User', 'globalStorage');
  await fs.mkdir(storage, { recursive: true });
  await fs.writeFile(path.join(storage, 'storage.json'), JSON.stringify({
    windowsState: { lastPluginDevelopmentHostWindow: { uiState }, lastActiveWindow: { uiState }, openedWindows: [] },
  }));
}
console.log('ParaFlow test workspace', testWorkspace, 'profile', testRoot, 'extension', testedExtension);
await build({ entryPoints: ['tests/host.ts'], outfile: '.test-output/host.cjs', bundle: true, format: 'cjs', platform: 'node', external: ['vscode'] });
const environment = { ...process.env };
delete environment.ELECTRON_RUN_AS_NODE;
// Use the selected official runtime with disposable test data and isolated extensions.
await runTests({ vscodeExecutablePath: executable, extensionDevelopmentPath: testedExtension, extensionTestsPath: path.resolve('.test-output/host.cjs'), extensionTestsEnv: environment,
  launchArgs: [workspace, '--user-data-dir=' + path.join(testRoot, 'user-data'), '--extensions-dir=' + (process.env.PARAFLOW_EXTENSIONS_DIR ?? path.join(runtime, 'extensions')), '--disable-extensions'] });
