import assert from 'node:assert/strict';
import { test } from 'node:test';
import { statistics, StatisticsCache } from '../src/shared/statistics';
import { toggleMode } from '../src/shared/modes';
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

