import type { EditorBinding, SourceChange } from './core-types';

// Test-only. Two animation frames give Chromium a chance to paint. They do
// not measure hardware input, IME conversion or actual pixel presentation.
const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

export async function testTyping(
  editor: HTMLElement,
  binding: EditorBinding,
  settled: () => Promise<boolean>,
  edit: SourceChange & { prepare?: boolean; table?: boolean },
) {
  const { from, to, insert } = edit;
  const scroller = editor.querySelector<HTMLElement>('.cm-scroller')!;
  const paragraph = () => [...editor.querySelectorAll<HTMLElement>('.cm-content > .cm-line')]
    .find(line => line.textContent?.startsWith('Example'));
  const layout = () => {
    const viewport = scroller.getBoundingClientRect();
    const table = editor.querySelector('.paraflow-markdown-table')?.getBoundingClientRect();
    const line = paragraph()?.getBoundingClientRect();
    return {
      scrollTop: scroller.scrollTop, viewportHeight: viewport.height,
      tableBottom: table && Math.round(table.bottom - viewport.top),
      paragraphTop: line && Math.round(line.top - viewport.top),
      tableCells: editor.querySelectorAll('.paraflow-table-cell-content').length,
      firstLine: editor.querySelector('.cm-content > .cm-line')?.textContent?.slice(0, 24),
    };
  };
  let initial;
  if (edit.prepare) {
    binding.restoreViewState({
      selection: { anchor: from, head: from },
      scrollAnchor: { position: from, offset: scroller.clientHeight / 2 },
    });
    await binding.focus();
    await nextFrame();
    await nextFrame();
    if (edit.table) {
      initial = layout();
      // A 51-row table is taller than the viewport. Recenter the actual
      // text line after CM has replaced its initial block height estimate.
      for (let i = 0; i < 6; i++) {
        const line = paragraph()?.getBoundingClientRect();
        const viewport = scroller.getBoundingClientRect();
        if (line) {
          const distance = line.top - viewport.top - viewport.height / 2;
          if (Math.abs(distance) < 2 && editor.querySelector('.paraflow-markdown-table')) break;
          scroller.scrollTop += distance;
        } else {
          const table = editor.querySelector('.paraflow-markdown-table')?.getBoundingClientRect();
          scroller.scrollTop = table
            ? scroller.scrollTop + table.bottom - viewport.top - viewport.height / 2 : 0;
        }
        await nextFrame();
        await nextFrame();
      }
    }
  }
  const cells = [...editor.querySelectorAll('.paraflow-markdown-table .paraflow-table-cell-content')];
  const start = performance.now();
  if (!binding.applyEdit({ from, to, insert }, binding.revision())) throw Error('Typing sample rejected');
  const dispatch = performance.now() - start;
  const acknowledged = settled().then(ok => {
    if (!ok) throw Error('Typing sample did not synchronize');
    return performance.now() - start;
  });
  const painted = nextFrame().then(nextFrame).then(() => performance.now() - start);
  const [ack, twoFrames] = await Promise.all([acknowledged, painted]);
  return {
    initial, layout: edit.table ? layout() : undefined,
    dispatch, twoFrames, ack, cells: cells.length,
    retained: cells.filter(cell => editor.contains(cell)).length,
    caret: binding.viewState().selection.head,
  };
}
