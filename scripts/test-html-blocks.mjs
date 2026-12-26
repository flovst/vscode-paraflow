import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { Window } from 'happy-dom';

const window = new Window({ url: 'https://paraflow.test/', settings: { enableJavaScriptEvaluation: true, disableCSSFileLoading: true } });
const { document } = window;
document.body.dataset.resourceBase = 'https://paraflow.test/notes/';
document.body.dataset.notePath = 'notes/test.md';
const core = window.eval(await fs.readFile('dist/editor-core.js', 'utf8') + '\nParaFlowEditor;');
const readme = (await fs.readFile('README.md', 'utf8')).replaceAll('\r\n', '\n');
const example = readme.match(/<details>[\s\S]*?<\/details>/)[0];
const paragraphs = await fs.readFile('docs/features/EN/paragraphs.en.md', 'utf8');
const clip = paragraphs.match(/<video [^>]*><\/video>/)[0];
const errors = [];
function mount(mode, text) {
  const root = document.body.appendChild(document.createElement('div'));
  const session = {
    snapshot: () => ({ text, editorText: text, revision: 0, editingEnabled: true, lineSeparator: '\n' }),
    subscribe: () => () => {}, apply() { throw Error('preview modified source'); }, assertCanApply() {},
  };
  const links = [];
  const onError = error => errors.push(String(error));
  const open = href => links.push(href);
  const view = mode === 'live' ? core.mount('live', root, session, onError, () => {}, undefined, open)
    : core.mountReading(root, session, onError, () => {}, open);
  return { root, view, links, destroy() { view.destroy(); root.remove(); } };
}

for (const open of ['', ' open']) {
  const block = '<details'+open+'>\n<summary>展开</summary>\n\n内容\n\n</details>';
  const text = '前一段\n\n'+block+'\n\n后一段';
  const {root,view,destroy}=mount('live',text);
  const content=root.querySelector('.cm-content'), after=text.indexOf('后一段');
  for (const [key,at,to] of [['ArrowRight',3,after],['ArrowLeft',after,3]]) {
    view.restoreViewState({selection:{anchor:at,head:at}});
    content.dispatchEvent(new window.KeyboardEvent('keydown',{key,keyCode:key==='ArrowRight'?39:37,bubbles:true,cancelable:true}));
    assert.equal(view.viewState().selection.head,to,key+' traverses the projected block and its separators');
  }
  const summary=root.querySelector('summary');
  assert.equal(summary.isContentEditable,false);
  summary.dispatchEvent(new window.KeyboardEvent('keydown',{key:'F2',bubbles:true,cancelable:true}));
  assert.ok(content.textContent.includes('<summary>展开</summary>'),'F2 still reveals source');
  destroy();
  for (const first of [true, false]) {
    const edge = mount('live', first ? block+'\n\n后一段' : '前一段\n\n'+block);
    const at = first ? block.length + 2 : 3;
    edge.view.restoreViewState({selection:{anchor:at,head:at}});
    await edge.view.focus();
    edge.root.querySelector('.cm-content').dispatchEvent(new window.KeyboardEvent('keydown',{
      key:first?'ArrowLeft':'ArrowRight', keyCode:first?37:39, bubbles:true, cancelable:true,
    }));
    await Promise.resolve();
    if (first) assert.equal(edge.view.viewState().selection.head,at,'no caret on a leading preview');
    else assert.ok(document.activeElement?.matches('.paraflow-document-tail-input'),'trailing preview leads to virtual row');
    edge.destroy();
  }
}

for (const mode of ['live', 'reading']) {
  const images = mount(mode, 'Images\n\n![one](./图%201.png)\n\n![two](./other.png)');
  const [one, two] = images.root.querySelectorAll('img[src]');
  const before = one.src;
  if (mode === 'live') core.transfers.refresh('./图%201.png');
  assert.ok(new URL(one.src).searchParams.has('pf-rev'), mode + ' displays the latest attachment');
  if (mode === 'live') assert.notEqual(one.src, before);
  assert.equal(two.src, 'https://paraflow.test/notes/other.png');
  images.destroy();

  const text = [clip, example, 'After the section'].join('\n\n');
  const { root, view, destroy } = mount(mode, text);
  const video = root.querySelector('video');
  assert.ok(video, mode + ' shows the paragraph guide video');
  assert.equal(video.controls, true);
  assert.equal(video.src, 'https://paraflow.test/assets/videos/paragraph/paragraph.mp4');
  video.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
  video.click();
  assert.ok(video.isConnected, 'native controls do not switch to source');
  const details = root.querySelector('details');
  assert.equal(details.querySelector('summary').textContent, 'Build from source');
  assert.ok(!details.open);
  details.open = true;
  assert.match(details.querySelector('pre code').textContent, /pnpm run typecheck/);
  assert.equal(details.querySelector('p code').textContent, 'dist/');
  assert.ok(!details.textContent.includes('After the section'));
  assert.ok(root.textContent.includes('After the section'));
  if (mode === 'live') {
    video.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
    assert.ok(root.textContent.includes(clip));
    view.setMode('source');
    assert.equal([...root.querySelectorAll('.cm-line')].map(line => line.textContent).join('\n'), text);
  }
  destroy();

  const nested = mount(mode, [
    '<details open>\n<summary>Parent</summary>', '**Bold** [note](other.md)',
    '```html\n</details>\n```', '<details><summary>Child</summary>', 'Nested text', '</details>',
    '</details>', '<details><summary>Simple</summary><p>Text</p></details>',
    '<video controls src="../资料/片 段.mp4"></video>',
  ].join('\n\n'));
  const outer = nested.root.querySelector('details');
  assert.equal(outer.open, true);
  assert.equal(outer.querySelector('strong').textContent, 'Bold');
  assert.equal(outer.querySelector('details').querySelector('summary').textContent, 'Child');
  assert.match(outer.querySelector('pre').textContent, /<\/details>/);
  outer.querySelector('a').click();
  assert.deepEqual(nested.links, ['other.md']);
  assert.equal(nested.root.querySelectorAll('details').length, 3);
  assert.equal(decodeURI(nested.root.querySelector('video').src), 'https://paraflow.test/资料/片 段.mp4');
  nested.destroy();
  const ignored = mount(mode, [
    '```html\n' + clip + '\n```', '`' + clip + '`', '<details><summary>Partial</summary>', 'still visible',
    '<video src="clip.mp4" onplay="run()"></video>', '<video src="../../outside.mp4"></video>',
    '<video src="javascript:run()"></video>', '<video src="file:///clip.mp4"></video>',
  ].join('\n\n'));
  assert.equal(ignored.root.querySelectorAll('details, video[src], [onplay]').length, 0);
  assert.ok(ignored.root.textContent.includes('still visible'));
  ignored.destroy();

  if (mode === 'live') {
    const tag = '<video src="../../outside.mp4"></video>';
    const fallback = mount(mode, tag);
    const source = fallback.root.querySelector('pre');
    assert.equal(source.textContent, tag);
    source.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
    assert.equal(fallback.root.querySelector('.cm-line')?.textContent, tag, 'F2 edits a video outside the workspace');
    fallback.destroy();
  }
}
assert.deepEqual(errors, []);
await window.happyDOM.close();
console.log('HTML blocks passed in live and reading views.');
