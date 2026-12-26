import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { Window } from 'happy-dom';

const window = new Window({ url: 'https://paraflow.test/', settings: { enableJavaScriptEvaluation: true, disableCSSFileLoading: true, suppressInsecureJavaScriptEnvironmentWarning: true } });
window.document.body.innerHTML = '<main></main>';
window.document.body.dataset.resourceBase = 'https://paraflow.test/';
const core = window.eval(await fs.readFile('dist/editor-core.js', 'utf8') + '\nParaFlowEditor;');
const source = 'Before [[Page|label]] after [plain](doc.md) end\n\n%% note %%\n\n> Quote\n\n> [!note] Title\n> Body\n> ## Heading\n\n> [!tip] Another\n> Subtitle\n> ---';
const session = {
  snapshot: () => ({ text: source, editorText: source, revision: 0, lineSeparator: '\n', editingEnabled: true }),
  subscribe: () => () => {},
  assertCanApply() {},
  requestAutomaticSave: async () => 'disabled',
  apply() { throw Error('selection test modified the document'); },
};
const root = window.document.querySelector('main');
const fail = error => { throw Error(String(error)); };
const binding = core.mount('live', root, session, fail, () => {});
const from = source.indexOf('[['), to = source.indexOf(']]') + 2, after = source.indexOf(' end')+1;
const visible = () => root.querySelector('.cm-content').textContent;
for (const [anchor,head,rendered] of [
  [1,1,true],[1,after,true],[after,1,true],[1,from+4,false],[to,after,false],[1,from,false],[to+1,after,true],
]) {
  binding.restoreViewState({ selection: { anchor, head } });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(!!root.querySelector('.paraflow-live-wiki'),rendered,anchor+' → '+head);
  assert.equal(root.querySelector('.paraflow-comment-visible')?.textContent,'%% note %%');
  assert.ok(!visible().includes('doc.md'),'crossing a normal link preserves the label');
}
const subheads = [...root.querySelectorAll('.paraflow-quoted-heading')];
assert.deepEqual(subheads.map(row => row.textContent), ['Heading', 'Subtitle']);
assert.ok(subheads.every(row => row.dataset.calloutEnds), 'padding follows the visible heading, including a hidden Setext underline');
const rails = [...root.querySelectorAll('[style*="--paraflow-quote-width"]')];
assert.ok(rails.length>=2);
for(const rail of rails) assert.equal(rail.style.getPropertyValue('--paraflow-quote-width'),'4px');
core.configureAppearance('night',{'comments.display':'editing'});
assert.equal(root.querySelector('.paraflow-comment-hidden')?.getAttribute('aria-hidden'),'true');
core.configureAppearance('github',{'comments.display':'always'});
assert.equal(root.querySelector('.paraflow-comment-visible')?.textContent,'%% note %%');
binding.destroy();
const reading = core.mountReading(root,session,fail);
assert.ok(!root.textContent.includes('%% note %%'));
reading.destroy();
await window.happyDOM.close();
console.log('Live Preview Wiki selection boundaries passed');
