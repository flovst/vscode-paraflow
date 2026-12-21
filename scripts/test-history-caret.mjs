import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';
import { build } from 'esbuild';
import { Window } from 'happy-dom';

const core = await fs.readFile('dist/editor-core.js', 'utf8');
const webview = await fs.readFile('dist/webview.js', 'utf8');
const inspect = await build({
  stdin: { contents: "export { EditorView } from '@codemirror/view';", resolveDir: process.cwd() },
  bundle: true, format: 'iife', globalName: 'Inspector', write: false,
});

// Run the actual Webview handshake. The host supplies the final document before
// historyFinished, so the CM caret may already have the desired source offset.
async function check(command, marked, expected, { live = true, typeAhead = false } = {}) {
  const label = command + ' ' + JSON.stringify(marked);
  const w = new Window({ url: 'https://paraflow.test/', settings: {
    enableJavaScriptEvaluation: true, disableCSSFileLoading: true, suppressInsecureJavaScriptEnvironmentWarning: true,
  } });
  const doc = w.document;
  doc.body.innerHTML = '<main id="editor"></main><div id="conflict"><button id="recover"></button><button id="compare"></button><button id="reload"></button></div>';
  doc.body.dataset.resourceBase = 'https://paraflow.test/';
  // happy-dom fires selectionchange synchronously inside CM's own DOM writes.
  // Queue it as a browser would to avoid re-entering EditorView.update.
  const dispatch = doc.dispatchEvent.bind(doc);
  doc.dispatchEvent = event => {
    if (event.type !== 'selectionchange') return dispatch(event);
    w.setTimeout(() => dispatch(event), 0);
    return true;
  };
  const { EditorView } = w.eval(inspect.outputFiles[0].text + '\nInspector;');
  const at = marked.indexOf('|'), source = marked.replace('|', '');
  const edited = marked.replace('|', '7');
  const redo = command === 'redo';
  const history = [redo ? edited : source];
  let cursor = 0, version = 1, mode;
  const errors = [];
  const send = data => w.dispatchEvent(new w.MessageEvent('message', { data }));
  const snapshot = ack => send({ type: 'snapshot', text: history[cursor], version, eol: '\n', ack });
  w.acquireVsCodeApi = () => ({
    getState() {}, setState() {},
    postMessage(message) {
      if (message.type === 'ready') {
        send({ type: 'initialMode', mode: 'SourceMode' });
        snapshot();
      } else if (message.type === 'edit') {
        assert.equal(message.baseVersion, version);
        const text = history[cursor];
        history.splice(++cursor, Infinity, text.slice(0, message.from) + message.insert + text.slice(message.to));
        version++;
        queueMicrotask(() => snapshot(message.id));
      } else if (message.type === 'command') {
        cursor += message.command === 'undo' ? -1 : 1;
        version++;
        queueMicrotask(() => {
          snapshot();
          if (typeAhead) {
            // A new edit can reach CM before the history completion message.
            const view = EditorView.findFromDOM(doc.querySelector('.cm-editor'));
            view.dispatch({ changes: { from: 1, insert: 'X' }, selection: { anchor: 2 }, userEvent: 'input.type' });
          }
          const finish = () => send({ type: 'historyFinished', requestId: message.requestId });
          if (typeAhead === 'acknowledged') queueMicrotask(finish);
          else finish();
        });
      } else if (message.type === 'mode') mode = message.mode;
      else if (message.type === 'modeRejected') errors.push(message.error);
      else if (message.type === 'error') errors.push(message.message);
    },
  });
  try {
    w.eval(core + '\n' + webview);
    const view = EditorView.findFromDOM(doc.querySelector('.cm-editor'));
    assert.equal(mode, 'SourceMode');
    view.focus();
    // For redo, first remove the literal in Source, then undo its removal.
    view.dispatch({
      changes: redo ? { from: at, to: at + 1 } : { from: at, insert: '7' },
      selection: { anchor: redo ? at : at + 1 }, userEvent: redo ? 'delete.backward' : 'input.type',
    });
    await setImmediate();
    if (redo) {
      send({ type: 'invoke', command: 'undo' });
      await setImmediate();
    }
    assert.equal(history[cursor], edited, label);
    if (live) {
      send({ type: 'switchMode', mode: 'LivePreview', requestId: 1 });
      await setImmediate();
      assert.deepEqual(errors, []);
      assert.equal(mode, 'LivePreview');
    }
    send({ type: 'invoke', command });
    await setImmediate();
    assert.equal(history[cursor], expected.replace('|', ''), label);
    assert.equal(view.state.selection.main.head, expected.indexOf('|'), label);
    assert.ok(view.state.selection.main.empty, label);
    view.dispatch(view.state.replaceSelection('8'));
    await setImmediate();
    assert.equal(history[cursor], expected.replace('|', '8'), label);
    assert.deepEqual(errors, []);
  } finally {
    await w.happyDOM.close();
  }
}

for (const command of ['undo', 'redo']) {
  await check(command, '|## Title', '## |Title');
  await check(command, 'a\n\n#|# Title', 'a\n\n## |Title');
  await check(command, 'a\n|\nb', 'a\n\n|b');
  await check(command, 'a\n\n|\n\nb', 'a\n\n|\n\nb');
  await check(command, 'a\n\n-| item', 'a\n\n- |item');
  await check(command, 'a\n\n>| text', 'a\n\n> |text');
  await check(command, '|## Title', '|## Title', { live: false });
}
await check('undo', 'a\n\n#|# Title', 'aX|\n\n## Title', { typeAhead: true });
await check('undo', 'a\n\n#|# Title', 'aX|\n\n## Title', { typeAhead: 'acknowledged' });
console.log('History caret passed for Source and Live Preview, heading/list/quote prefixes, separators and editable blank paragraphs.');
