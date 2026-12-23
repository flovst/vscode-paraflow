import assert from 'node:assert/strict';
import { test } from 'node:test';
import { statistics, StatisticsCache, StatisticsRefresh } from '../src/shared/statistics';
import { toggleMode } from '../src/shared/modes';
import { statisticUnits } from '../src/shared/status-menu';
test('statistics use the document total for each English unit and stable Chinese labels', () => {
  const one = statistics('a');
  assert.deepEqual(statisticUnits(one, false), { characters: 'Character', words: 'Word', lines: 'Line', minutes: 'Minute' });
  assert.deepEqual(statisticUnits(statistics(''), false), { characters: 'Characters', words: 'Words', lines: 'Line', minutes: 'Minutes' });
  assert.deepEqual(statisticUnits(statistics('a b\n'), false), { characters: 'Characters', words: 'Words', lines: 'Lines', minutes: 'Minute' });
  assert.deepEqual(statisticUnits(one, true), { characters: '字符', words: '词', lines: '行', minutes: '分钟' });
  assert.deepEqual(statisticUnits(one, true), statisticUnits(statistics('a b\n'), true));
});
test('six mode paths follow the confirmed matrix', () => {
 for (const [mode, source, reading] of [['LivePreview','SourceMode','ReadingView'],['ReadingView','SourceMode','LivePreview'],['SourceMode','LivePreview','ReadingView']] as const) { assert.equal(toggleMode(mode,'source'),source); assert.equal(toggleMode(mode,'reading'),reading); }
});
test('full source metrics include markup, code and math; exclude whitespace from code points', () => {
 const en = statistics('Hello world\n'); assert.equal(en.words,2); assert.equal(en.characters,10); assert.equal(en.lines,2);
 const zh = statistics('你好世界'); assert.equal(zh.han,4); assert.ok(zh.words > 1);
 const mixed = statistics('**你好** `x` $y$ 😀\n'); assert.equal(mixed.characters,13); assert.equal(mixed.han,2); assert.equal(mixed.lines,2);
 assert.equal(statistics('').minutes,0); assert.equal(statistics('中'.repeat(401)).minutes,2);
});
test('same-version cursor movements reuse full-document metrics', () => {
 const cache = new StatisticsCache(); let reads=0; const source = () => { reads++; return 'hello\n'.repeat(10000); };
 const first=cache.get('file:a',1,source);
 for(let i=0;i<1000;i++) assert.equal(cache.get('file:a',1,source),first);
 assert.equal(reads,1); assert.equal(first.value.words,10000); assert.equal(first.value.lines,10001);
 cache.get('file:a',2,source); assert.equal(reads,2); cache.delete('file:a'); cache.get('file:a',2,source); assert.equal(reads,3);
});

test('unchanged and full selections reuse metrics without losing zero words or empty selections', () => {
  const cache = new StatisticsCache();
  const doc = cache.get('file:a', 1, () => 'hello 中文!');
  const selected = cache.selection(doc, 'hello 中文');
  assert.equal(cache.selection(doc, 'hello 中文'), selected);
  assert.equal(cache.selection(doc, doc.source), doc.value);
  assert.equal(cache.selection(doc, '!')?.words, 0);
  assert.equal(cache.selection(doc, ''), undefined);
  assert.equal(cache.selection(doc, undefined), undefined);
  assert.equal(cache.selection(doc, '其他')?.characters, 2);
});

test('continuous edits count the latest version once per window without starving updates', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const cache = new StatisticsCache();
  const results: number[] = [];
  let version = 0;
  const refresh = new StatisticsRefresh<string>(() => {
    results.push(cache.get('file:a', version, () => 'word '.repeat(version)).value.words);
  });
  for (let i = 0; i < 10; i++) {
    version++;
    refresh.defer('panel');
    assert.ok(refresh.waitingFor('panel'));
    t.mock.timers.tick(40);
  }
  assert.deepEqual(results, [5, 10]);
  assert.equal(refresh.waitingFor('panel'), false);
});

test('opening statistics flushes once and closing or switching panels cancels pending counts', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let runs = 0;
  const refresh = new StatisticsRefresh<string>(() => runs++);
  refresh.defer('left');
  refresh.flush();
  assert.equal(runs, 1);
  refresh.flush();
  t.mock.timers.tick(300);
  assert.equal(runs, 1);
  refresh.defer('left');
  t.mock.timers.tick(100);
  refresh.defer('right');
  assert.equal(refresh.waitingFor('left'), false);
  assert.ok(refresh.waitingFor('right'));
  t.mock.timers.tick(100);
  assert.equal(runs, 1);
  refresh.cancel();
  t.mock.timers.tick(300);
  assert.equal(runs, 1);
});

