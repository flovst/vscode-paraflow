import assert from 'node:assert/strict';
import { build } from 'esbuild';

async function load(entry, name) {
  const bundle = await build({ entryPoints: [entry], bundle: true, format: 'esm', write: false });
  return import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')).then(module => module[name]);
}

const tableEdgeDestination = await load('core/editor/features/table/edgeGeometry.ts', 'tableEdgeDestination');
const htmlTableEdgeDestination = await load('core/editor/features/table/htmlEdgeGeometry.ts', 'htmlTableEdgeDestination');
const rows = [0, 20, 40].map(top => ({ top, bottom: top + 20, left: 0, right: 120 }));
const columns = [0, 40, 80].map(left => ({ top: 0, bottom: 60, left, right: left + 40 }));

assert.equal(tableEdgeDestination(rows, 'row', 1, 1, 60, 5), 0, 'a row before the selection stays before it');
assert.equal(tableEdgeDestination(rows, 'row', 1, 1, 60, 25), 1, 'the selected row remains a no-op target');
assert.equal(tableEdgeDestination(rows, 'row', 1, 1, 60, 45), 2, 'a row after the selection moves below the target row');
assert.equal(tableEdgeDestination(columns, 'column', 1, 1, 5, 30), 0, 'a column before the selection stays before it');
assert.equal(tableEdgeDestination(columns, 'column', 1, 1, 50, 30), 1, 'the selected column remains a no-op target');
assert.equal(tableEdgeDestination(columns, 'column', 1, 1, 90, 30), 2, 'a column after the selection moves beyond the target column');

const table = { top: 0, bottom: 60, left: 0, right: 120 };
const clip = { ...table };
const htmlRows = rows.map((row, index) => ({ first: index, last: index, start: row.top, end: row.bottom }));
assert.equal(htmlTableEdgeDestination(table, clip, htmlRows, 'row', 1, 1, 60, 45, 16)?.destination, 2,
  'HTML and Markdown rows use the same after-target destination');
console.log('Table edge geometry passed: before, selected, after and row/column targets.');
