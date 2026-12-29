import type { EditorBinding } from './core-types';
import type { TestResult } from '../shared/sync';
import { testReadingLink } from './test-links';
import { testTyping } from './test-typing';

function svgMathText(node: Element) {
  return [...node.querySelectorAll('svg [data-c], svg text')].map(glyph => glyph.hasAttribute('data-c')
    ? String.fromCodePoint(parseInt(glyph.getAttribute('data-c')!, 16)) : glyph.textContent).join('').normalize('NFKC');
}

function measureMathTooltip(editor: HTMLElement) {
  const cm = editor.querySelector('.paraflow-mode-surface:not([hidden]) .cm-editor')!;
  const tip = cm.querySelector<HTMLElement>('.paraflow-math-tooltip');
  if (!tip) return null;
  const box = tip.getBoundingClientRect(), view = cm.getBoundingClientRect();
  const scroll = cm.querySelector('.cm-scroller')!.getBoundingClientRect();
  return {
    source: tip.dataset.mathSource,
    revealed: [...cm.querySelectorAll('.paraflow-math-source-text')].map(el => el.textContent).join(''),
    rendered: tip.querySelector('.katex-html')?.textContent ?? svgMathText(tip),
    errors: tip.querySelectorAll('.paraflow-math-error').length,
    visible: getComputedStyle(tip).visibility === 'visible' && box.width > 0 && box.height > 0,
    bounds: [box.left, box.top, box.right, box.bottom],
    viewport: [Math.max(0, view.left, scroll.left), Math.max(0, view.top, scroll.top),
      Math.min(innerWidth, view.right, scroll.right), Math.min(innerHeight, view.bottom, scroll.bottom)],
  };
}

async function measureMath(editor: HTMLElement, binding: EditorBinding, focus?: number) {
  const surface = editor.querySelector<HTMLElement>('.paraflow-mode-surface:not([hidden])')!;
  const table = surface.querySelector('table')!;
  const cells = () => [...table.tBodies[0].rows[0].cells];
  if (focus !== undefined) {
    await document.fonts.ready;
    const other = cells()[2].querySelector('.katex, mjx-container');
    const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    const geometry = () => {
      const row = table.tBodies[0].rows[0];
      const below = [...surface.querySelectorAll('.cm-line')].find(line => line.textContent === 'AfterTable')!;
      return [...cells().map(cell => cell.getBoundingClientRect().width),
        row.getBoundingClientRect().height, below.getBoundingClientRect().top];
    };
    const before = geometry();
    binding.restoreEditingSelection({ anchor: focus, head: focus });
    await binding.focus();
    await frame();
    const first = geometry();
    for (let i = 0; i < 4; i++) await frame();
    return { before, first, settled: geometry(), retained: !!other && cells()[2].querySelector('.katex, mjx-container') === other,
      focused: cells()[0].contains(document.activeElement), revealed: cells()[0].textContent,
      selection: binding.viewState().selection };
  }
  const vector = cells()[0].querySelector('.katex-html, mjx-container');
  const jax = !!surface.querySelector('mjx-container');
  return {
    engine: jax ? 'mathjax' : 'katex',
    reading: !!surface.querySelector('.paraflow-reading'),
    theme: document.body.dataset.contentTheme,
    color: vector && getComputedStyle(vector).color,
    numbers: surface.querySelectorAll('.eqn-num, [data-mml-node="mlabeledtr"]').length,
    mathOverflow: [...surface.querySelectorAll<HTMLElement>('.paraflow-math-render, .katex-display')]
      .some(el => getComputedStyle(el).overflowX === 'auto' && el.scrollWidth > el.clientWidth),
    references: jax ? [...surface.querySelectorAll('.MathJax_ref')].map(svgMathText)
      : [...surface.querySelectorAll('.katex-mathml mtext')].map(node => node.textContent),
    bold: surface.querySelectorAll('mi[mathvariant="bold"], mjx-container [data-c="1D431"]').length,
    workspace: jax ? svgMathText(cells()[2]) : cells()[2].querySelector('mi')?.textContent,
    errors: surface.querySelectorAll('.paraflow-math-error').length,
  };
}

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
      if (m.ui.sourceWidth !== undefined) {
        const cm = editor.querySelector<HTMLElement>('.cm-editor')!;
        const content = cm.querySelector<HTMLElement>('.cm-content')!;
        cm.style.width = m.ui.sourceWidth ? m.ui.sourceWidth + 'px' : '';
        // Mirror the narrow Webview's horizontal padding inside a wider test window.
        content.style.paddingInline = m.ui.sourceWidth ? '18px' : '';
      }
      if (typeof m.ui.position === 'number') binding.restoreViewState({ selection: { anchor: m.ui.position, head: m.ui.selectionEnd ?? m.ui.position } });
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      let result: unknown;
      if (m.ui.statusMenu) {
        const action = m.ui.statusMenu.action;
        const popup = () => editor.querySelector<HTMLElement>('.paraflow-status-menu');
        const buttons = () => [...(popup()?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
        if (action === 'inspect') {
          const current = popup();
          result = current ? {
            open: true,
            title: current.getAttribute('aria-label'),
            kind: current.dataset.kind,
            right: editor.getBoundingClientRect().right-current.getBoundingClientRect().right,
            bottom: editor.getBoundingClientRect().bottom-current.getBoundingClientRect().bottom,
            items: buttons().map(button => ({
              id: button.dataset.item,
              label: button.querySelector('span:nth-child(2)')?.textContent,
              detail: button.querySelector('.paraflow-status-menu-detail')?.textContent,
              checked: button.getAttribute('aria-checked') === 'true',
              active: button === document.activeElement,
            })),
          } : { open: false, items: [], width: innerWidth, focused: document.hasFocus() };
        } else {
          const current = popup();
          if (!current) throw Error('Status menu is not open');
          if (action === 'click') {
            const item = buttons().find(button => button.dataset.item === String(m.ui.statusMenu.item ?? ''));
            if (!item) throw Error('Missing status menu item ' + m.ui.statusMenu.item);
            item.click();
          } else if (action === 'outside') {
            document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
          } else {
            const key = ({ down: 'ArrowDown', up: 'ArrowUp', home: 'Home', end: 'End', escape: 'Escape', tab: 'Tab' } as Record<string, string>)[action];
            if (!key) throw Error('Unknown status menu action ' + action);
            (document.activeElement ?? current).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
          }
          await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
          result = { open: !!popup(), focus: document.activeElement?.className ?? document.activeElement?.tagName };
        }
      }
      else if (m.ui.link) result = await testReadingLink(editor, m.ui.link);
      else if (m.ui.context) {
        await binding.focus();
        const surface = editor.querySelector<HTMLElement>('.paraflow-mode-surface:not([hidden])')!;
        const selector = m.ui.context.selector as string | undefined;
        const target = surface.querySelector<HTMLElement>(selector ?? '.cm-content, article');
        if (!target) throw Error('Missing context target ' + selector);
        const range = document.createRange();
        range.selectNodeContents(target);
        const box = target.tagName === 'IMG' ? target.getBoundingClientRect() : range.getBoundingClientRect();
        // Exercise the capture handler without presenting a native popup in automated tests.
        editor.addEventListener('contextmenu', e => { e.stopPropagation(); e.preventDefault(); }, { once: true });
        target.dispatchEvent(new MouseEvent('contextmenu', { bubbles:true, cancelable:true, button:2,
          clientX: selector ? box.left + box.width / 2 : 0, clientY: selector ? box.top + box.height / 2 : 0 }));
        result = JSON.parse(editor.dataset.vscodeContext!);
      }
      else if (m.ui.transfer) {
        const scope = editor.querySelector<HTMLElement>('.paraflow-mode-surface:not([hidden])')!;
        const content = scope.querySelector<HTMLElement>('.cm-content,article')!;
        const { names, drop, repeat } = m.ui.transfer;
        await binding.focus();
        const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL0WQAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
        for (let i = 0; i < (repeat ?? 1); i++) {
          const transfer = new DataTransfer();
          for (const name of names) transfer.items.add(name.endsWith('.png')
            ? new File([png], name, { type: 'image/png' })
            : new File(['Text content'], name, { type: 'text/plain' }));
          if (drop) {
            const line = content.querySelector('.cm-line') ?? content;
            const box = line.getBoundingClientRect();
            line.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer,
              clientX: box.left + 1, clientY: box.top + box.height / 2 }));
          } else {
            content.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer }));
          }
        }
        await flushInput();
        result = { text: source(), selection: binding.viewState().selection };
      }
      else if (m.ui.htmlPreview) {
        const scope = editor.querySelector<HTMLElement>('.paraflow-mode-surface:not([hidden])')!;
        const video = scope.querySelector('video');
        const details = scope.querySelector('details');
        if (m.ui.htmlPreview === 'play' && video && details) {
          video.muted = true;
          await video.play();
          if (!details.open) details.querySelector('summary')?.click();
        }
        result = { time: video?.currentTime, width: video?.videoWidth, error: video?.error?.message,
          controls: video?.controls, opened: details?.open, code: details?.querySelector('pre')?.innerText,
          bold: details?.querySelector('strong')?.textContent,
          hiddenPlaying: [...editor.querySelectorAll('.paraflow-mode-surface[hidden] video')].some(el => !(el as HTMLVideoElement).paused),
          text: source() };
      }
      else if (m.ui.diagram) {
        const scope = editor.querySelector<HTMLElement>('.paraflow-mode-surface:not([hidden])')!;
        if (m.ui.diagram === 'click') scope.querySelector<HTMLButtonElement>('.paraflow-mermaid-live')?.click();
        const image = scope.querySelector<HTMLImageElement>('.paraflow-mermaid-preview img');
        const svg = image && decodeURIComponent(image.src.slice(image.src.indexOf(',') + 1));
        const drawing = svg ? new DOMParser().parseFromString(svg, 'image/svg+xml') : undefined;
        // Only measure markers referenced by edges. Mermaid also emits unused marker sizes.
        const arrows = Array.from(drawing?.querySelectorAll<SVGPathElement>('path[marker-end]') ?? [], edge => {
          const id = edge.getAttribute('marker-end')!.match(/#([^)]+)/)?.[1];
          const marker = id && drawing?.getElementById(id);
          const { x, y } = edge.getPointAtLength(edge.getTotalLength());
          return { x, y, width: Number(marker && marker.getAttribute('markerWidth')), height: Number(marker && marker.getAttribute('markerHeight')) };
        });
        result = {
          frames: document.querySelectorAll('iframe').length, loadError: document.body.dataset.mermaidError,
          theme: document.body.dataset.contentTheme,
          alt: image?.alt, image: image && [image.naturalWidth, image.naturalHeight],
          labels: drawing?.documentElement.textContent?.slice(-480), arrows,
          shadow: svg && /filter\s*(?::|=)\s*["']?\s*(?:drop-shadow\(|url\([^)]*shadow)/i.test(svg),
          diagram: svg?.match(/paraflow-diagram-\d+/)?.[0],
          inline: scope.querySelectorAll('svg[id^=paraflow-diagram-]').length,
          companion: !!scope.querySelector('.paraflow-mermaid-companion'),
          error: scope.querySelector('.paraflow-mermaid-preview [role=status]')?.textContent,
          source: scope.querySelector('pre[data-md-code-language] code,.paraflow-mermaid-live code')?.textContent,
          text: source(),
        };
      }
      else if (m.ui.typing) result = await testTyping(editor, binding, settled, m.ui.typing);
      else if (m.ui.math?.tooltip) {
        if (m.ui.position !== undefined) await binding.focus();
        await document.fonts.ready;
        result = measureMathTooltip(editor);
      }
      else if (m.ui.math) result = await measureMath(editor, binding, m.ui.math.focus);
      else if (m.ui.selectionPaint) {
        await binding.focus();
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        const surface = editor.querySelector<HTMLElement>('.paraflow-mode-surface:not([hidden])')!;
        const paragraph = surface.querySelector('article p');
        const active = [...surface.querySelectorAll<HTMLElement>('.cm-selectionBackground')]
          .find(node => node.offsetWidth > 0 && node.offsetHeight > 0);
        const projected = active?.closest('.paraflow-list-selection-layer');
        result = {
          mode: paragraph ? 'reading' : projected ? 'projected' : 'source',
          blend: projected && getComputedStyle(projected).mixBlendMode,
          color: paragraph ? getComputedStyle(paragraph, '::selection').backgroundColor
            : active ? getComputedStyle(active).backgroundColor : undefined,
          focused: !!surface.querySelector('.cm-focused'), selection: binding.viewState().selection,
        };
      }
      else if (m.ui.settings) {
        const cm = editor.querySelector<HTMLElement>('.cm-editor')!;
        const content = editor.querySelector<HTMLElement>('.cm-content')!;
        const rootStyle = getComputedStyle(document.documentElement);
        const card = content.querySelector<HTMLElement>('.paraflow-callout-header-with-body');
        const palette = ['foreground', 'background', 'accent', 'table-border', 'code-background', 'quote-color', 'code-token-keyword']
          .map(name => rootStyle.getPropertyValue('--paraflow-' + name).trim());
        result = {scheme: document.documentElement.dataset.paraflowColorScheme, palette,
          theme:document.body.dataset.contentTheme, font:getComputedStyle(cm).fontSize, wrap:document.body.dataset.wrapCells,
          zoom: Number(rootStyle.getPropertyValue('--paraflow-editor-zoom')),
          callout: card && {
            style: cm.dataset.paraflowCalloutStyle, top: parseFloat(getComputedStyle(card).paddingTop),
            gap: parseFloat(getComputedStyle(card).paddingBottom),
            ends: [...content.querySelectorAll('.paraflow-callout-surface:not([data-callout-ends=""]), .paraflow-table-block')].map(row => {
              const style = getComputedStyle(row);
              return row.classList.contains('paraflow-code-row')
                ? [parseFloat(style.borderBottomWidth), parseFloat(style.borderRightWidth)]
                : [parseFloat(style.paddingBottom), parseFloat(style.paddingRight)];
            }),
          },
          headings: [1, 2].map(level => {
            const heading = editor.querySelector(`.paraflow-mode-surface:not([hidden]) :is(.cm-line.paraflow-heading-${level}, article h${level})`);
            return heading && parseFloat(getComputedStyle(heading).fontSize);
          }),
          active:!!content.querySelector('.cm-activeLine'), numbers:!!cm.querySelector('.cm-lineNumbers'),
          marker: document.body.dataset.marker, selection:binding.viewState().selection, length:source().length,
          memory:(performance as Performance & {memory?:{usedJSHeapSize:number}}).memory?.usedJSHeapSize};
      } else if (m.ui.documentLayout) {
        if (m.ui.sourceMatch) binding.revealSourceRange(m.ui.sourceMatch);
        const scroller = editor.querySelector<HTMLElement>('.cm-scroller');
        if (scroller && typeof m.ui.scrollFraction === 'number')
          scroller.scrollTop = (scroller.scrollHeight - scroller.clientHeight) * m.ui.scrollFraction;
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
        if (m.ui.convertTable) {
          const toolbar = editor.querySelectorAll<HTMLElement>('.paraflow-mode-surface:not([hidden]) .paraflow-table-toolbar')[m.ui.tableIndex];
          const press = (selector: string) => {
            const button = toolbar.querySelector<HTMLButtonElement>(selector)!;
            button.focus();
            button.click();
          };
          const index = ['top','middle','bottom'].indexOf(m.ui.convertTable);
          if (index >= 0) {
            const group = toolbar.querySelectorAll('.paraflow-table-toolbar-align')[1];
            group.querySelectorAll('button')[index].click();
          } else {
            press('.paraflow-table-toolbar-source');
            press('[data-table-panel=source] > button');
            if (m.ui.convertTable === 'force') press('.paraflow-table-conversion-review button:last-child');
          }
        }
        let trackPreview;
        if (typeof m.ui.tableDrag === 'string') {
          const table = editor.querySelectorAll<HTMLTableElement>('.cm-content table')[m.ui.tableEdge];
          table.scrollIntoView({block:'center'});
          const row = m.ui.tableDrag === 'row', box = table.getBoundingClientRect();
          const tracks = row ? [...table.rows].slice(table.tHead?.rows.length ?? 0) : [...table.rows[0].cells];
          const [first,next] = tracks.map(el => el.getBoundingClientRect());
          const point = (r: DOMRect) => row
            ? {clientX:box.left-2, clientY:r.top+r.height/2}
            : {clientX:r.left+r.width/2, clientY:box.top-2};
          const from = point(first), to = point(next);
          const target = document.elementFromPoint(from.clientX,from.clientY)!;
          const send = (type:string, coords:typeof from) => target.dispatchEvent(new PointerEvent(type, {
            ...coords, pointerType:'mouse', pointerId:8, isPrimary:true, bubbles:true,
            cancelable:true, button:0, buttons:type==='pointerup'?0:1,
          }));
          send('pointerdown',from);
          send('pointermove',to);
          const preview = document.querySelector('[data-table-drag-preview],[data-html-table-drag-preview]');
          const marker = document.querySelector('[data-table-drop-marker],[data-html-table-drop-marker]');
          const rect = preview?.getBoundingClientRect(), line = marker?.getBoundingClientRect();
          if (rect && line && preview?.querySelector('table')) {
            trackPreview = row
              ? [rect.top+rect.height/2-to.clientY, line.top-next.bottom]
              : [rect.left+rect.width/2-to.clientX, line.left-next.right];
          }
          send('pointerup',to);
        } else if (m.ui.tableEdge !== undefined) {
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
        if (m.ui.key) document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: m.ui.key, ctrlKey:!!m.ui.ctrl, shiftKey:!!m.ui.shift, keyCode: ({Enter:13,Tab:9,Backspace:8,Home:36,End:35,ArrowLeft:37,ArrowUp:38,ArrowRight:39,ArrowDown:40} as Record<string,number>)[m.ui.key], bubbles:true, cancelable:true }));
        if (m.ui.input !== undefined) {
          if (document.activeElement?.matches('.paraflow-document-tail-input, .paraflow-table-cell-input, .paraflow-table-cell-content')) document.activeElement.dispatchEvent(new InputEvent('beforeinput',{inputType:'insertText',data:m.ui.input,bubbles:true,cancelable:true}));
          else if (document.activeElement?.dispatchEvent(new InputEvent('beforeinput',{inputType:'insertText',data:m.ui.input,bubbles:true,cancelable:true})))
              document.execCommand('insertText',false,m.ui.input);
        }
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        await settled();
        const hit = editor.querySelector<HTMLElement>('.paraflow-mode-surface:not([hidden]) .paraflow-source-hit');
        const hitBox = hit?.getBoundingClientRect();
        const excerpt = hit?.closest('.reading-search-source');
        result = { text:source(), selection:binding.viewState().selection, focus:document.activeElement?.className,
          excerptBelowText: excerpt && excerpt.getBoundingClientRect().top >= excerpt.closest('.paraflow-reading')!.getBoundingClientRect().bottom,
          visibleHit: hitBox?.height && hitBox.top >= 0 && hitBox.bottom <= innerHeight ? hit?.textContent : undefined,
          trackPreview, selectedCompletion: m.ui.completions && editor.querySelector(
            '.paraflow-wiki-completions:not(.cm-tooltip-autocomplete-disabled) li[aria-selected="true"] .cm-completionLabel',
          )?.textContent,
          images: m.ui.images && [...editor.querySelectorAll<HTMLImageElement>('.paraflow-mode-surface:not([hidden]) img')].map(el => [el.naturalWidth, el.naturalHeight]),
          markers: m.ui.markers && [...editor.querySelectorAll<HTMLElement>('.paraflow-list-bullet')].map(el => {
            const { width, height } = el.getBoundingClientRect();
            return { depth: Number(el.dataset.listDepth), width: width * devicePixelRatio, height: height * devicePixelRatio };
          }),
          formulas:editor.querySelectorAll('.katex').length,
          mathColors:[...editor.querySelectorAll('.paraflow-math-source-text')].map(el=>{
            const style=getComputedStyle(el);
            return [style.color,style.webkitTextFillColor,getComputedStyle(editor.querySelector('.cm-content')!).color];
          }),
          gridCells: editor.querySelectorAll('.paraflow-html-table [data-grid-selected]').length,
          paint: [...editor.querySelectorAll('.paraflow-list-selection-layer .cm-selectionBackground')].map(el=>el.getBoundingClientRect().top),
          selectionText:document.getSelection()?.toString(),
          scroll: typeof m.ui.scrollFraction === 'number' && {
            top: scroller?.scrollTop, strong: editor.querySelectorAll('.paraflow-live-strong').length,
            tabs: [...editor.querySelectorAll('.paraflow-fixed-tab')].map(el=>el.getBoundingClientRect().width),
          },
          selectedLine: m.ui.selectionEnd !== undefined && (() => {
            const active = editor.querySelector('.cm-activeLine');
            if (!active) return;
            const rect = active.getBoundingClientRect();
            return { fill:getComputedStyle(active).backgroundColor, covered:[...editor.querySelectorAll('.cm-selectionBackground')].some(el=>{
              const box=el.getBoundingClientRect();
              return box.right > rect.left && box.top < rect.bottom && box.bottom > (rect.top+rect.bottom)/2;
            }) };
          })(),
          cursors:[...editor.querySelectorAll('.cm-cursor')].filter(el=>el.closest('.cm-focused')&&getComputedStyle(el).visibility!=='hidden').map(el=>({height:el.getBoundingClientRect().height,top:el.getBoundingClientRect().top})),
          nativeCaret:(()=>{const s=document.getSelection();if(!s?.isCollapsed||!s.rangeCount)return null;const r=s.getRangeAt(0).getBoundingClientRect();return {height:r.height,top:r.top};})(),
          viewport: scroller?.getBoundingClientRect(),
          tail: editor.querySelectorAll('.paraflow-document-tail-input').length,
          rows:[...editor.querySelectorAll('.cm-content > *, .paraflow-document-tail-input')].filter(el=>(el as HTMLElement).offsetHeight>0).map(el=>({text:el.textContent,cls:el.className,top:el.getBoundingClientRect().top,height:el.getBoundingClientRect().height})),
          tables:[...editor.querySelectorAll('.paraflow-reading table, .paraflow-table-block table, .paraflow-html-table table')].filter(table => (table as HTMLElement).offsetHeight > 0).map(table => ({
            width:table.getBoundingClientRect().width,
            cells:[...(table.querySelector('tr')?.children ?? [])].map(cell=>cell.getBoundingClientRect().width) })) };
      } else if (m.ui.sourceLayout) {
        await document.fonts.ready;
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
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
