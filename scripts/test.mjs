import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
const suites = ['sync', 'lifecycle', 'input-recovery', 'modes-statistics', 'math-sequence', 'math-preamble', 'wiki', 'attachments', 'remote-mirror'];
await build({ entryPoints: suites.map(name => 'tests/' + name + '.test.ts'), bundle: true, platform: 'node', format: 'cjs', outdir: '.test-output', outExtension: { '.js': '.cjs' } });
const result = spawnSync(process.execPath, ['--test', ...suites.map(name => '.test-output/' + name + '.test.cjs')], { stdio: 'inherit' });
if (result.status !== 0) process.exit(result.status ?? 1);
await import('./test-editor.mjs');
await import('./test-host-history.mjs');
await import('./test-history-caret.mjs');
await import('./test-focus.mjs');
await import('./test-search-matrix.mjs');
await import('./test-native-menu.mjs');
await import('./test-input-recovery.mjs');

await import('./test-reading.mjs');
await import('./test-html-blocks.mjs');
await import('./test-document-math.mjs');
await import('./test-code-math-performance.mjs');
await import('./test-table-refresh.mjs');
await import('./test-table-geometry.mjs');

await import('./test-appearance.mjs');
await import('./test-appearance-order.mjs');

await import('./test-list-keyboard.mjs');
await import('./test-list-incremental.mjs');
await import('./test-mixed-incremental.mjs');
await import('./test-paragraph-incremental.mjs');
await import('./test-view-modes.mjs');
await import('./test-status-menu.mjs');
await import('./test-live-preview-selection.mjs');
await import('./test-mermaid-shadow.mjs');
await import('./test-document-tail.mjs');
await import('./test-mode-conflict.mjs');
