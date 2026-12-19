import type { EditorBinding } from './core-types';
import type { TestResult } from '../shared/sync';

export function createTestDriver(editor: HTMLElement, source: () => string,
  settled: () => Promise<boolean>, flushInput: () => Promise<boolean | undefined>, send: (result: TestResult) => void) {
  let deferredTestInsert: string | undefined;
  let deferredTestDelay = 0;
  let deferredTestCommit: Promise<void> | undefined;

  async function commit(binding: EditorBinding) {
    // Test-only simulation of an input owner committing after host focus changed.
    if (deferredTestInsert !== undefined) {
      const insert = deferredTestInsert; deferredTestInsert = undefined;
      const delay = deferredTestDelay;
      deferredTestCommit = (async () => {
        if (delay) await new Promise(resolve => setTimeout(resolve, delay));
        if (!binding.applyEdit({ from: source().length, to: source().length, insert }, binding.revision())) throw Error('Deferred LP edit rejected');
      })();
    }
    await deferredTestCommit;
    deferredTestCommit = undefined;
  }
  async function run(m: any, binding?: EditorBinding) {
    if (!binding) throw Error('Editor not mounted');
    if (m.ui) {
      if (typeof m.ui.position === 'number') binding.restoreViewState({ selection: { anchor: m.ui.position, head: m.ui.selectionEnd ?? m.ui.position } });
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      let result: unknown;
      if (m.ui.settings) {
        const cm = editor.querySelector<HTMLElement>('.cm-editor')!;
        const content = editor.querySelector<HTMLElement>('.cm-content')!;
        result = {font:getComputedStyle(cm).fontSize, wrap:document.body.dataset.wrapCells,
          active:!!content.querySelector('.cm-activeLine'), numbers:!!cm.querySelector('.cm-lineNumbers'),
          marker: document.body.dataset.marker, selection:binding.viewState().selection, length:source().length,
          memory:(performance as Performance & {memory?:{usedJSHeapSize:number}}).memory?.usedJSHeapSize};
      } else if (m.ui.documentLayout) {
        if (m.ui.tail) {
          const input = editor.querySelector('.paraflow-document-tail-input');
          for (const type of ['pointerdown','pointerup'])
            input?.dispatchEvent(new PointerEvent(type, { bubbles:true, cancelable:true, shiftKey:!!m.ui.shiftClick }));
        }
        else if (m.ui.position !== undefined) await binding.focus();
        if (m.ui.drag) {
          const cells = editor.querySelectorAll('.paraflow-html-table td');
          const tail = editor.querySelector('.paraflow-document-tail-input')!;
          const line = [...editor.querySelectorAll('.cm-line')].find(el => el.textContent === 'EndNeedle')!;
          function point(el: Element, offset: number) {
            const box = el.getBoundingClientRect();
            return {clientX: box.left + offset, clientY: box.top + box.height / 2};
          }
          function pointer(type: string, el: Element, offset: number) {
            const coords = point(el, offset);
            const target = document.elementFromPoint(coords.clientX, coords.clientY)!;
            target.dispatchEvent(new PointerEvent(type, {...coords, button:0, buttons:type==='pointerup'?0:1,
              pointerType:'mouse', isPrimary:true, pointerId:7, bubbles:true, cancelable:true}));
          }
          if (m.ui.drag === 'tail') {
            pointer('pointerdown', tail, 3);
            pointer('pointermove', line, 18);
            pointer('pointerup', line, 18);
          } else {
            pointer('pointerdown', cells[0], 12);
            pointer('pointermove', cells[m.ui.drag === 'span' ? 2 : 1], 12);
            if (m.ui.drag === 'return') pointer('pointermove', cells[0], 39);
            pointer('pointerup', m.ui.drag === 'return' ? cells[0] : cells[m.ui.drag === 'span' ? 2 : 1], 12);
          }
        }
        if (m.ui.tableEdge !== undefined) {
          const table=editor.querySelectorAll('.paraflow-table-block table, .paraflow-html-table table')[m.ui.tableEdge];
          const box=table.getBoundingClientRect(), x=box.left-6, y=box.top+box.height/2;
          const target=document.elementFromPoint(x,y)!;
          target.dispatchEvent(new PointerEvent('pointerdown',{clientX:x,clientY:y,button:0,pointerId:1,bubbles:true,cancelable:true}));
          if (m.ui.tableDrag) {
            const end=[...editor.querySelectorAll('.cm-line')].find(el=>el.textContent==='EndNeedle')!.getBoundingClientRect();
            document.dispatchEvent(new PointerEvent('pointermove',{clientX:end.left+65,clientY:end.top+end.height/2,buttons:1,pointerId:1,bubbles:true,cancelable:true}));
          }
          target.dispatchEvent(new PointerEvent('pointerup',{clientX:x,clientY:y,button:0,pointerId:1,bubbles:true,cancelable:true}));
        }
        if (m.ui.key) document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: m.ui.key, shiftKey:!!m.ui.shift, keyCode: ({Enter:13,Backspace:8,Home:36,End:35,ArrowLeft:37,ArrowUp:38,ArrowRight:39,ArrowDown:40} as Record<string,number>)[m.ui.key], bubbles:true, cancelable:true }));
        if (m.ui.input !== undefined) {
          if (document.activeElement?.matches('.paraflow-document-tail-input, .paraflow-table-cell-input, .paraflow-table-cell-content')) document.activeElement.dispatchEvent(new InputEvent('beforeinput',{inputType:'insertText',data:m.ui.input,bubbles:true,cancelable:true}));
          else if (document.activeElement?.dispatchEvent(new InputEvent('beforeinput',{inputType:'insertText',data:m.ui.input,bubbles:true,cancelable:true})))
              document.execCommand('insertText',false,m.ui.input);
        }
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        await settled();
        result = { text:source(), selection:binding.viewState().selection, focus:document.activeElement?.className,
          formulas:editor.querySelectorAll('.katex').length,
          mathColors:[...editor.querySelectorAll('.paraflow-math-source-text')].map(el=>{
            const style=getComputedStyle(el);
            return [style.color,style.webkitTextFillColor,getComputedStyle(editor.querySelector('.cm-content')!).color];
          }),
          gridCells: editor.querySelectorAll('.paraflow-html-table [data-grid-selected]').length,
          paint: [...editor.querySelectorAll('.paraflow-list-selection-layer .cm-selectionBackground')].map(el=>el.getBoundingClientRect().top),
          selectionText:document.getSelection()?.toString(),
          cursors:[...editor.querySelectorAll('.cm-cursor')].filter(el=>el.closest('.cm-focused')&&getComputedStyle(el).visibility!=='hidden').map(el=>({height:el.getBoundingClientRect().height,top:el.getBoundingClientRect().top})),
          nativeCaret:(()=>{const s=document.getSelection();if(!s?.isCollapsed||!s.rangeCount)return null;const r=s.getRangeAt(0).getBoundingClientRect();return {height:r.height,top:r.top};})(),
          tail: editor.querySelectorAll('.paraflow-document-tail-input').length,
          rows:[...editor.querySelectorAll('.cm-content > *, .paraflow-document-tail-input')].filter(el=>(el as HTMLElement).offsetHeight>0).map(el=>({text:el.textContent,cls:el.className,top:el.getBoundingClientRect().top,height:el.getBoundingClientRect().height})),
          tables:[...editor.querySelectorAll('.paraflow-reading table, .paraflow-table-block table, .paraflow-html-table table')].filter(table => (table as HTMLElement).offsetHeight > 0).map(table => ({
            width:table.getBoundingClientRect().width,
            cells:[...(table.querySelector('tr')?.children ?? [])].map(cell=>cell.getBoundingClientRect().width) })) };
      } else if (m.ui.sourceLayout) {
        const cm = editor.querySelector<HTMLElement>('.cm-editor')!;
        const gutter = cm.querySelector<HTMLElement>('.cm-gutters')!;
        const numbers = cm.querySelector<HTMLElement>('.cm-lineNumbers')!;
        const line = cm.querySelector<HTMLElement>('.cm-content .cm-line')!;
        const active = cm.querySelector<HTMLElement>('.cm-activeLine')!;
        result = { width: cm.clientWidth, lines: [...cm.querySelectorAll('.cm-content > .cm-line')].slice(0,4).map(el => [el.className,el.getBoundingClientRect().top,el.getBoundingClientRect().height]),
          theme: document.body.dataset.contentTheme, border: getComputedStyle(gutter).borderRightWidth,
          gap: line.getBoundingClientRect().left - numbers.getBoundingClientRect().right,
          background: getComputedStyle(active).backgroundColor,
          activeRect: { top: active.getBoundingClientRect().top, height: active.getBoundingClientRect().height },
          gutterRects: [...cm.querySelectorAll('.cm-activeLineGutter')].map(el => ({ top: el.getBoundingClientRect().top, height: el.getBoundingClientRect().height, style: el.getAttribute('style') })),
          gutterBackgrounds: [...cm.querySelectorAll('.cm-activeLineGutter')].map(el => getComputedStyle(el).backgroundColor),
          bridge: getComputedStyle(numbers.querySelector('.cm-activeLineGutter')!, '::after').width };
      } else {
        const menu = editor.querySelector<HTMLElement>('.paraflow-status-menu');
        result = { count: menu?.querySelectorAll('button').length ?? 0, labels: menu?.textContent,
          bottom: menu ? editor.getBoundingClientRect().bottom - menu.getBoundingClientRect().bottom : null };
        if (typeof m.ui.menuItem === 'string') {
          const button = [...(menu?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(el => el.dataset.item === m.ui.menuItem);
          if (!button) throw Error('Menu item not present'); button.click();
        }
      }
      send({ type: 'testResult', id: m.id, text: JSON.stringify(result) }); return;
    }
    if (m.composition) {
      // Test the Webview -> extension -> durable storage path without claiming OS IME input.
      let surface = editor.querySelector<HTMLElement>('[data-test-input]');
      if (!surface) { surface = document.createElement('div'); surface.dataset.testInput = 'true'; surface.contentEditable = 'true'; editor.append(surface); }
      const { phase, text } = m.composition;
      if (!['compositionstart', 'compositionupdate', 'compositionend'].includes(phase)) throw Error('Unknown test composition phase');
      surface.textContent = text;
      surface.dispatchEvent(new CompositionEvent(phase, { bubbles: true, data: text }));
      await Promise.resolve();
      if (phase === 'compositionend') await flushInput();
      send({ type: 'testResult', id: m.id, text: source() });
      return;
    }
    if (m.compare) document.querySelector<HTMLButtonElement>('#compare')!.click();
    await binding.focus();
    if (m.deferUntilFlush) { deferredTestInsert = m.insert; deferredTestDelay = typeof m.deferUntilFlush === 'number' ? m.deferUntilFlush : 0; }
    else if (m.insert !== undefined && !binding.applyEdit({ from: source().length, to: source().length, insert: m.insert }, binding.revision())) throw Error('LP edit rejected');
    await settled();
    send({ type: 'testResult', id: m.id, text: source() });
  }
  return { run, commit };
}
