// Called only by the extension test driver. Exercise the rendered anchor's own
// handler so the real Webview, resource resolver and extension host participate.
export function testReadingLink(editor: HTMLElement, link: { label: string; id?: string; live?: boolean; inspect?: boolean; source?: boolean }) {
  if (link.inspect) {
    const root = editor.querySelector<HTMLElement>(link.live ? '.cm-scroller' : '.paraflow-reading')!;
    const row = [...root.querySelectorAll(link.live ? '.cm-line' : 'article h2')]
      .find(node => node.textContent?.endsWith(link.label));
    const top = row && row.getBoundingClientRect().top - root.getBoundingClientRect().top;
    return { top, height: root.clientHeight };
  }
  if (link.live) {
    const mark = [...editor.querySelectorAll(link.source ? '.cm-content .cm-line' : '.cm-content :is(.paraflow-live-link,.paraflow-live-wiki)')].find(node => node.textContent === link.label);
    if (!mark) throw Error('Missing live link ' + link.label + ' in ' + editor.querySelector('.cm-line')?.outerHTML);
    const range = editor.ownerDocument.createRange();
    range.selectNodeContents(mark);
    const box = range.getBoundingClientRect();
    const point = { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
    // The press may reveal source and replace the mark. Re-hit-test for each event.
    for (const type of ['mousedown', 'mouseup', 'click']) {
      const hit = editor.ownerDocument.elementFromPoint(point.clientX, point.clientY);
      if (!hit?.closest('.cm-content')) throw Error('Link not on editor surface ' + link.label);
      hit.dispatchEvent(new MouseEvent(type, {
        ...point, bubbles: true, cancelable: true, ctrlKey: true, detail: 1,
        button: 0, buttons: type === 'mousedown' ? 1 : 0,
      }));
    }
    return { label: link.label };
  }
  const root = editor.querySelector<HTMLElement>('.paraflow-reading')!;
  const anchors = [...root.querySelectorAll<HTMLAnchorElement>('article a[href]')];
  const anchor = link.label === 'footnote' ? anchors.find(a => a.hasAttribute('data-footnote-ref'))
    : link.label === 'backref' ? anchors.find(a => a.hasAttribute('data-footnote-backref'))
    : anchors.find(a => a.textContent === link.label);
  if (!anchor) throw Error('Missing test anchor ' + link.label);
  const target = link.id && editor.ownerDocument.getElementById(link.id);
  if (link.id && (!target || !root.contains(target))) throw Error('Missing test target ' + link.id);
  const before = root.scrollTop;
  anchor.click();
  const top = target ? target.getBoundingClientRect().top - root.getBoundingClientRect().top : undefined;
  return { href: anchor.getAttribute('href'), before, after: root.scrollTop, top, height: root.clientHeight };
}
