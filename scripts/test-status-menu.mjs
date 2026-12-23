import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Window } from 'happy-dom';

const bundle = await build({ entryPoints: ['src/webview/status-menu.ts'], bundle: true, format: 'iife', globalName: 'StatusMenuAdapter', write: false });
const window = new Window({ url: 'https://paraflow.test/', width: 1200, height: 900 });
const document = window.document;
document.body.innerHTML = '<main id="editor"></main>';
const root = document.querySelector('main');
const { statusMenu } = window.eval(bundle.outputFiles[0].text + '\nStatusMenuAdapter;');
const sent = [], restored = [];
const adapter = statusMenu(root, message => sent.push(message), () => restored.push(true));
const take = () => JSON.parse(JSON.stringify(sent.splice(0)));
const menu = { type: 'statusMenu', id: 'statistics-1', kind: 'statistics', title: 'Word Count', items: [
  { id: 'words', label: 'Words', detail: '1 / 31', checked: true },
  { id: 'characters', label: 'Characters', detail: '7 / 169', checked: false },
] };

adapter.show(menu);
let popup = root.querySelector('.paraflow-status-menu');
assert.ok(popup);
assert.equal(popup.getAttribute('role'), 'menu');
assert.equal(popup.getAttribute('aria-label'), 'Word Count');
let buttons = [...popup.querySelectorAll('button')];
assert.equal(buttons.length, 2);
assert.equal(document.activeElement, buttons[0]);
assert.equal(buttons[0].getAttribute('aria-checked'), 'true');
buttons[0].dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
assert.equal(document.activeElement, buttons[1]);
buttons[1].click();
assert.deepEqual(take(), [{ type: 'statusMenuAction', id: 'statistics-1', item: 'characters' }]);
assert.equal(restored.length, 1);
assert.equal(root.querySelector('.paraflow-status-menu'), null);

adapter.show({ ...menu, id: 'statistics-2' });
popup = root.querySelector('.paraflow-status-menu');
assert.ok(popup);
buttons = [...popup.querySelectorAll('button')];
buttons[0].dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
buttons[1].dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
assert.deepEqual(take(), [{ type: 'statusMenuAction', id: 'statistics-2', item: 'characters' }]);
assert.equal(restored.length, 2);

adapter.show({ ...menu, id: 'statistics-3' });
popup = root.querySelector('.paraflow-status-menu');
assert.ok(popup);
popup.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
assert.deepEqual(take(), [{ type: 'statusMenuAction', id: 'statistics-3' }]);
assert.equal(restored.length, 3);

adapter.show({ ...menu, id: 'statistics-4' });
document.body.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
assert.deepEqual(take(), [{ type: 'statusMenuAction', id: 'statistics-4' }]);
assert.equal(restored.length, 3, 'outside dismissal does not steal editor focus');

adapter.show({ ...menu, id: 'statistics-5' });
adapter.close();
assert.deepEqual(take(), [{ type: 'statusMenuAction', id: 'statistics-5' }]);
assert.equal(restored.length, 3, 'programmatic close does not steal editor focus');
adapter.destroy();
console.log('Status menu passed: render, keyboard navigation, selection, Escape, outside dismissal and cleanup.');
