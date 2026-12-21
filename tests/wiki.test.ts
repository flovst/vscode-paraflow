import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWikiIndex } from '../core/preview/wikiIndex';
import { parseWikiLinks, formatWikiInsertion } from '../core/preview/wikiLinks';

test('Wiki searches respect path, heading, alias and policy', () => {
  const index = createWikiIndex([], { caseSensitive: false });
  index.add('A', '项目/工作记录.MARKDOWN');
  index.add('B', 'Notes/Résumé.md');
  assert.deepEqual(index.resolve('工作记录#标题'), { kind: 'ready', noteId: 'A', relativePath: '项目/工作记录.MARKDOWN', heading: '标题' });
  assert.equal(index.resolve('Notes/Résume\u0301').kind, 'ready');
  assert.equal(index.resolve('notes/résumé.md').kind, 'ready');
  assert.deepEqual(index.resolve('#小节'), { kind: 'fragment', fragment: '小节' });
  for (const path of ['../工作记录', '/工作记录', 'C:/工作记录','工作记录#', '../Notes/Résumé.md', '']) assert.equal(index.resolve(path).kind, 'missing');
  const value = formatWikiInsertion(index, 'A', '别名', '小节');
  assert.equal(value, '[[工作记录#小节|别名]]');
  assert.equal(parseWikiLinks(value)[0].displayText, '别名');
  assert.equal(parseWikiLinks('![[image.png]]').length, 0);
});

test('Incremental Wiki updates disambiguate root and sibling files including .markdown', () => {
  const index = createWikiIndex([], { caseSensitive: true });
  index.add('a', 'topic.md');
  index.add('b', 'chapter/topic.md');
  index.add('c', 'chapter/topic.markdown');
  assert.equal(index.resolve('Topic').kind, 'missing');
  const duplicates = index.resolve('topic');
  assert.ok(duplicates.kind === 'ambiguous');
  assert.deepEqual(duplicates.candidates.map(c => c.noteId), ['c','b','a']);
  assert.equal(index.insertionTarget('a'), './topic');
  assert.equal(index.insertionTarget('b'), 'chapter/topic.md');
  assert.equal(index.insertionTarget('c'), 'chapter/topic.markdown');
  for (const item of index.suggest('top')) {
    const match = index.resolve(item.target);
    assert.ok(match.kind === 'ready');
    assert.equal(match.relativePath, item.path);
  }
  index.remove('c');
  assert.equal(index.insertionTarget('b'), 'chapter/topic');
  index.add('b', 'chapter/updated.md');
  assert.equal(index.insertionTarget('a'), 'topic');
  assert.equal(index.resolve('chapter/topic').kind, 'missing');
  assert.deepEqual(index.suggest('up'), [{ target: 'updated', label: 'updated', path: 'chapter/updated.md' }]);
  assert.equal(index.suggest('', 1).length, 1);
});

test('A late exact match outranks a full page of prefixes and stays current after changes', () => {
  const index = createWikiIndex([], { caseSensitive: false });
  for (let i = 0; i < 200; i++) index.add(String(i), 'A/Plan ' + i + '.md');
  assert.equal(index.suggest('pl').length, 60);
  index.add('last', 'Z/PLAN.md');
  assert.equal(index.suggest('plan', 1)[0].path, 'Z/PLAN.md');
  index.remove('last');
  assert.equal(index.suggest('plan', 1)[0].path, 'A/Plan 0.md');
  assert.equal(index.suggest('Plan 0', 1)[0].path, 'A/Plan 0.md');
});
