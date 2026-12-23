import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { Window } from 'happy-dom';

const window = new Window({ url: 'https://paraflow.test/', settings: { enableJavaScriptEvaluation: true, disableCSSFileLoading: true, suppressInsecureJavaScriptEnvironmentWarning: true } });
window.document.body.innerHTML = '<main></main>';
window.document.body.dataset.resourceBase = 'https://paraflow.test/';
const core = window.eval(await fs.readFile('dist/editor-core.js', 'utf8') + '\nParaFlowEditor;');
const source = 'Before [[Page|label]] after';
let text = source;
const session = {
  snapshot: () => ({ text, editorText: text, revision: 0, lineSeparator: '\n', editingEnabled: true }),
  subscribe: () => () => {},
  assertCanApply() {},
  requestAutomaticSave: async () => 'disabled',
  apply() { throw Error('selection test modified the document'); },
};
const root = window.document.querySelector('main');
const binding = core.mount('live', root, session, error => { throw Error(String(error)); }, () => {});
await new Promise(resolve => setTimeout(resolve, 20));
assert.equal(root.querySelectorAll('.paraflow-live-wiki').length, 1, 'unselected Wiki link is rendered');
const from = source.indexOf('[['), to = source.indexOf(']]') + 2;
const before = from - 3, after = to + 3;
binding.restoreViewState({ selection: { anchor: before, head: after } });
await new Promise(resolve => setTimeout(resolve, 10));
assert.equal(root.querySelectorAll('.paraflow-live-wiki').length, 1, 'a selection crossing over the link keeps it rendered');
binding.restoreViewState({ selection: { anchor: before, head: from + 4 } });
await new Promise(resolve => setTimeout(resolve, 10));
assert.equal(root.querySelectorAll('.paraflow-live-wiki').length, 0, 'an endpoint inside the link reveals source');
binding.restoreViewState({ selection: { anchor: after, head: before } });
await new Promise(resolve => setTimeout(resolve, 10));
assert.equal(root.querySelectorAll('.paraflow-live-wiki').length, 1, 'reverse selection crossing over the link keeps it rendered');
binding.destroy();
await window.happyDOM.close();
console.log('Live Preview Wiki selection boundaries passed');
