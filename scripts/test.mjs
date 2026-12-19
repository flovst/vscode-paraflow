import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
await build({ entryPoints: ['tests/sync.test.ts', 'tests/lifecycle.test.ts', 'tests/input-recovery.test.ts', 'tests/modes-statistics.test.ts'], bundle: true, platform: 'node', format: 'cjs', outdir: '.test-output', outExtension: { '.js': '.cjs' } });
const result = spawnSync(process.execPath, ['--test', '.test-output/sync.test.cjs', '.test-output/lifecycle.test.cjs', '.test-output/input-recovery.test.cjs', '.test-output/modes-statistics.test.cjs'], { stdio: 'inherit' });
if (result.status !== 0) process.exit(result.status ?? 1);
await import('./test-editor.mjs');
await import('./test-host-history.mjs');
await import('./test-focus.mjs');
await import('./test-search-matrix.mjs');
await import('./test-native-menu.mjs');
await import('./test-input-recovery.mjs');

await import('./test-reading.mjs');

await import('./test-appearance.mjs');

await import('./test-list-keyboard.mjs');
await import('./test-view-modes.mjs');
await import('./test-status-menu.mjs');
await import('./test-document-tail.mjs');
await import('./test-mode-conflict.mjs');
