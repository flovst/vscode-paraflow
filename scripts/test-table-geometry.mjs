import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  stdin: { contents: `
    export * from './core/editor/features/table/edgeGeometry';
    export * from './core/editor/features/table/htmlEdgeGeometry';
  `, resolveDir:process.cwd() },
  bundle:true,format:'esm',write:false,
});
const { tableEdgeDestination, htmlTableEdgeTracks, tableEdgeHit } =
  await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const table = { top:0,bottom:100,left:0,right:100 };
const tracks = Array.from({length:5}, (_,i) => ({first:i,last:i,start:i*20,end:i*20+20}));
for (const axis of ['row','column']) {
  const row = axis === 'row';
  const drop = (start,end,point,clip=table) => tableEdgeDestination(
    table, clip, tracks, axis, start, end, row ? 50 : point, row ? point : 50, 16);
  for (const first of [0,1,3,4]) for (const last of [first,Math.min(4,first+1)]) {
    for (const track of tracks) for (const point of [track.start+1,track.end-1]) {
      const to = track.first;
      const target = to < first ? {destination:to, coordinate:track.start}
        : to > last ? {destination:to-last+first, coordinate:track.end} : null;
      assert.deepEqual(drop(first,last,point),target,`${axis} ${first}–${last} → ${point}`);
    }
  }
  assert.equal(drop(0,0,61,{...table,[row?'bottom':'right']:70}),null,'hidden insertion edge');
  assert.equal(drop(0,0,101),null,'outside table');
  // Chromium at 125% can report different floats for the same painted border.
  for (const delta of [-0.00003052, 0.00003052, 2]) {
    const measured = tracks.map(t => t.first === 2 ? {...t, start:t.start+delta} : t);
    const move = point => tableEdgeDestination(table, table, measured, axis, 1, 1,
      row ? 50 : point, row ? point : 50, 16);
    assert.deepEqual(move(50), delta > 1 ? null : {destination:2,coordinate:60}, axis + ' fractional border');
    assert.deepEqual(move(10), delta > 1 ? null : {destination:0,coordinate:0}, axis + ' reverse');
    assert.deepEqual(move(40.00001), delta > 1 ? null : {destination:2,coordinate:60}, axis + ' border');
  }
}
const merged = htmlTableEdgeTracks({rows:1,columns:3,anchors:[
  {column:0,cell:{columnSpan:2}},{column:2,cell:{columnSpan:1}}
]}, [table], [{left:0,right:70},{left:70,right:100}]);
assert.deepEqual(tableEdgeHit(table,table,merged,65,0,16),{axis:'column',first:0,last:1});
assert.deepEqual(tableEdgeDestination(table,table,merged.columns,'column',0,1,71,10,16),
  {destination:1,coordinate:100},'the merged track moves as a unit');
assert.equal(tableEdgeDestination(table,table,merged.columns,'column',0,0,71,10,16),null);
console.log('Table edge geometry passed for both axes, whole tracks, clipped and merged cells.');
