import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Window } from 'happy-dom';

const w = new Window({ settings: { enableJavaScriptEvaluation: true } });
w.document.body.innerHTML = '<main id="editor"></main><div id="conflict"><button id="reload"></button><button id="recover"></button><button id="compare"></button></div>';
const sent = [], applied = [];
let session;
w.acquireVsCodeApi = () => ({ getState() {}, setState() {}, postMessage(message) { sent.push(message); } });
w.ParaFlowEditor = {
  transfers: { connect() {}, async settled() {} },
  configureAppearance(theme, settings) { applied.push([theme, settings?.['appearance.fontSize']]); },
  mount(mode, parent, editorSession) {
    session = editorSession;
    return { whenInputSettled() {}, viewState: () => ({ selection: { anchor: 1, head: 1 } }) };
  },
};
const bundle = await build({ entryPoints: ['src/webview/main.ts'], bundle: true, format: 'iife', write: false });
w.eval(bundle.outputFiles[0].text);
const send = data => w.dispatchEvent(new w.MessageEvent('message', { data }));
const appearance = (theme, size) => send({ type: 'appearance', theme, settings: { theme, 'appearance.fontSize': size } });
const compose = type => w.document.querySelector('#editor').dispatchEvent(new w.CompositionEvent(type, { bubbles: true }));
const tick = () => new Promise(resolve => setImmediate(resolve));

send({ type: 'snapshot', version: 1, text: 'A' });
compose('compositionstart');
appearance('night', 16);
session.apply([{ from: 1, to: 1, insert: '你' }]);
compose('compositionend');
await tick();
const edit = sent.find(message => message.type === 'edit');
assert.equal(edit.insert, '你');
// The host may send more settings before acknowledging the committed text.
appearance('github', 18);
appearance('github', 20);
assert.deepEqual(applied, [['vscode', undefined]]);
send({ type: 'snapshot', version: 2, text: 'A你', ack: edit.id });
await tick();
assert.deepEqual(applied, [['vscode', undefined], ['github', 20]]);
assert.equal(session.snapshot().editorText, 'A你');
assert.equal(sent.filter(message => message.type === 'edit').length, 1);
appearance('github', 20);
appearance('night', 17);
assert.deepEqual(applied, [['vscode', undefined], ['github', 20], ['night', 17]]);
assert.deepEqual(sent.filter(message => message.type === 'error'), []);
await w.happyDOM.close();
console.log('Appearance order passed during composition, delayed acknowledgment and subsequent updates.');
