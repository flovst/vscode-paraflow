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
await build({ entryPoints: ['tests/host.ts'], outfile: '.test-output/host.cjs', bundle: true, format: 'cjs', platform: 'node', external: ['vscode'] });
const environment = { ...process.env };
delete environment.ELECTRON_RUN_AS_NODE;
// Use the selected official runtime with disposable test data and isolated extensions.
await runTests({ vscodeExecutablePath: executable, extensionDevelopmentPath: testedExtension, extensionTestsPath: path.resolve('.test-output/host.cjs'), extensionTestsEnv: environment,
  launchArgs: [testWorkspace, '--user-data-dir=' + path.join(testRoot, 'user-data'), '--extensions-dir=' + (process.env.PARAFLOW_EXTENSIONS_DIR ?? path.join(runtime, 'extensions')), '--disable-extensions'] });
