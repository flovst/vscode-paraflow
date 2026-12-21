import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({ entryPoints: ['src/extension/status-picker.ts'], bundle: true, format: 'esm', write: false });
const { showStatusPicker } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const items = [
  { id: 'words', label: 'Words', description: '1 / 31', checked: true },
  { id: 'characters', label: 'Characters', description: '7 / 169', checked: false },
];
for (const action of ['cancel', 'select', 'keyboard', 'empty']) {
  const events = [];
  const picker = {
    selectedItems: [],
    onDidAccept(fn) { this.accept = fn; }, onDidHide(fn) { this.hide = fn; },
    show() { events.push('show'); }, dispose() { events.push('dispose'); },
  };
  showStatusPicker(picker, 'Word Count', items, id => events.push(id), () => events.push('closed'));
  assert.equal(picker.title, 'Word Count');
  assert.equal(picker.items[0].description, '1 / 31');
  assert.equal(picker.activeItems[0], picker.items[0]);
  assert.match(picker.activeItems[0].label, /check/);
  if (action === 'select') picker.selectedItems = [picker.items[1]];
  if (action === 'empty') {
    picker.activeItems = [];
    picker.accept();
    assert.deepEqual(events, ['show']);
  }
  if (action === 'cancel' || action === 'empty') picker.hide();
  else picker.accept();
  const expected = action === 'select' ? ['characters'] : action === 'keyboard' ? ['words'] : [];
  assert.deepEqual(events, ['show', 'closed', 'dispose', ...expected]);
}
console.log('Native status picker passed: selection counts, current item, empty filter, accept and cancel.');
