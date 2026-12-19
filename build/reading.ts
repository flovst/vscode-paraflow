import { editorDisplay } from './preferences';
import { codeDisplayOptions } from '../core/editor/displayPreference';
import { renderMarkdown } from '../core/preview/markdownRenderer';
import { READING_VIEW_CSS } from '../core/preview/styles';
import { relativeMarkdownTarget } from '../core/preview/resourceResolver';
import { createDocumentSearchBar, isPressed } from '../core/editor/documentSearchBar';
import { SearchQuery } from '@codemirror/search';
import { EditorState } from '@codemirror/state';
import { createCodeBlockDisplay } from '../core/preview/codeBlockDisplay';

// Reuse the upstream sanitized renderer, source anchors, search UI and CM query engine.
export function mountReading(parent, session, onError, onSelection, openLink) {
  const document = parent.ownerDocument;
  const root = document.createElement('section'); root.className = 'paraflow-reading'; root.tabIndex = 0;
  root.setAttribute('role', 'document'); root.setAttribute('aria-label', 'ReadingView');
  const style = document.createElement('style'); style.textContent = `@scope (.paraflow-reading) { ${READING_VIEW_CSS.replaceAll(':root', ':scope')} }`;
  if (document.documentElement.dataset.paraflowTheme) root.dataset.paraflowTheme = document.documentElement.dataset.paraflowTheme;
  const article = document.createElement('article');
  article.dataset.paraflowImageCenter = String(editorDisplay.get().imageCenter);
  const search = createDocumentSearchBar(document, onError); search.dom.hidden = true;
  const excerpt = document.createElement('pre'); excerpt.className = 'reading-search-source'; excerpt.hidden = true;
  root.append(style, search.dom, excerpt, article); parent.append(root);
  let source = '', revision = -1, selected = { anchor: 0, head: 0 }, matches = [], index = -1;
  let disposeCode = () => {};
  let options = codeDisplayOptions(editorDisplay.get());
  function paintCode() {
    disposeCode = createCodeBlockDisplay(article, options, text => navigator.clipboard.writeText(text), onError);
  }
  const stopSettings = editorDisplay.subscribe(() => {
    article.dataset.paraflowImageCenter = String(editorDisplay.get().imageCenter);
    const next = codeDisplayOptions(editorDisplay.get());
    if (JSON.stringify(options) !== JSON.stringify(next)) {
      options = next;
      disposeCode();
      paintCode();
    }
  });
  let active = true;
  const context = { rootPath: '/', currentRelativePath: document.body.dataset.notePath || 'document.md', policy: { caseSensitive: true }, absolutePath: (_root, relative) => '/' + relative,
    wikiIndex: { resolve: () => ({ kind: 'missing' }), insertionTarget: id => id }, viewportAnchors: true, locale: document.documentElement.lang.startsWith('zh') ? 'zh-CN' : 'en-US' };
  const relative = target => relativeMarkdownTarget(context.currentRelativePath, target.relativePath, context.policy) + (target.fragment ? '#' + encodeURIComponent(target.fragment) : '');
  const anchors = () => [...article.querySelectorAll('[data-md-source-from]')];
  let pendingAnchor;
  function locate(offset) {
    return anchors().filter(e => +e.dataset.mdSourceFrom <= offset && offset <= +e.dataset.mdSourceTo).sort((a,b) => (+a.dataset.mdSourceTo - +a.dataset.mdSourceFrom) - (+b.dataset.mdSourceTo - +b.dataset.mdSourceFrom))[0]
      || anchors().find(e => +e.dataset.mdSourceFrom >= offset) || article.lastElementChild;
  }
  function locateVisible(position) {
    let best, bestDistance = Infinity, bestLength = Infinity;
    for (const block of anchors()) {
      if (root.clientHeight && !block.getBoundingClientRect().height) continue;
      const from = +block.dataset.mdSourceFrom;
      const to = +(block.dataset.mdSourceTo ?? from);
      const length = to - from;
      const distance = Math.max(from - position, position - to, 0);
      if (distance < bestDistance || (distance === bestDistance && length < bestLength)) {
        best = block; bestDistance = distance; bestLength = length;
      }
    }
    return best || locate(position);
  }
  function captureScrollAnchor() {
    if (root.scrollTop <= 0) return undefined;
    if (!root.clientHeight) return pendingAnchor && { position: pendingAnchor.position, offset: pendingAnchor.offset };
    const top = root.getBoundingClientRect().top + root.clientTop;
    const bottom = top + root.clientHeight;
    let partial;
    for (const block of anchors()) {
      if (block.dataset.mdSourceTo === undefined) continue;
      const rect = block.getBoundingClientRect();
      if (!rect.height || rect.bottom <= top || rect.top >= bottom) continue;
      const anchor = { position: +block.dataset.mdSourceFrom, offset: rect.top - top };
      if (anchor.offset >= 0) return anchor;
      if (!partial || anchor.offset >= partial.offset) partial = anchor;
    }
    return partial;
  }
  function applyPendingAnchor() {
    if (!pendingAnchor || !root.clientHeight) return;
    const block = locateVisible(pendingAnchor.position);
    if (!block) return;
    const top = root.getBoundingClientRect().top + root.clientTop;
    root.scrollTop += block.getBoundingClientRect().top - top - pendingAnchor.offset;
    root.scrollLeft = pendingAnchor.left;
  }
  const resize = document.defaultView?.ResizeObserver ? new document.defaultView.ResizeObserver(applyPendingAnchor) : undefined;
  const cancelPendingAnchor = () => { pendingAnchor = undefined; resize?.disconnect(); };
  function applyAnchor(anchor, left = 0, fallbackScrollTop) {
    pendingAnchor = { position: anchor.position, offset: anchor.offset, left };
    if (root.clientHeight) {
      applyPendingAnchor();
      resize?.observe(article);
      resize?.observe(root);
    } else if (fallbackScrollTop !== undefined) {
      root.scrollTop = fallbackScrollTop;
      root.scrollLeft = left;
    } else {
      locate(anchor.position)?.scrollIntoView?.({ block: 'start' });
    }
  }
  const scrollIntentEvents = ['wheel', 'pointerdown', 'keydown', 'touchstart'];
  for (const name of scrollIntentEvents) root.addEventListener(name, cancelPendingAnchor, true);
  article.addEventListener('load', applyPendingAnchor, true);
  function reveal(offset) {
    cancelPendingAnchor();
    const block = locate(offset); if (!block) return;
    for (let e = block; e && e !== article; e = e.parentElement) if (e.tagName === 'DETAILS') e.open = true;
    root.querySelectorAll('.reading-search-match').forEach(e => e.classList.remove('reading-search-match'));
    block.classList.add('reading-search-match'); block.scrollIntoView?.({ block: 'center' });
  }
  function find(navigate = false, backwards = false) {
    const query = new SearchQuery({ search: search.input.value, caseSensitive: isPressed(search.matchCase), wholeWord: isPressed(search.wholeWord), regexp: isPressed(search.regexp) });
    matches = [];
    if (query.valid && search.input.value) {
      const cursor = query.getCursor(EditorState.create({ doc: source }));
      while (!cursor.next().done) matches.push({ anchor: cursor.value.from, head: cursor.value.to });
    }
    index = matches.length ? (navigate ? (index + (backwards ? -1 : 1) + matches.length) % matches.length : 0) : -1;
    search.showResult(index + 1, matches.length, !query.valid);
    excerpt.hidden = index < 0;
    if (index >= 0) {
      selected = matches[index]; reveal(selected.anchor);
      excerpt.replaceChildren(document.createTextNode(source.slice(Math.max(0, selected.anchor - 35), selected.anchor)));
      const mark = document.createElement('mark'); mark.textContent = source.slice(selected.anchor, selected.head) || '↵'; excerpt.append(mark, document.createTextNode(source.slice(selected.head, selected.head + 35)));
      onSelection?.();
    }
  }
  function close() { search.dom.hidden = true; excerpt.hidden = true; root.querySelectorAll('.reading-search-match').forEach(e => e.classList.remove('reading-search-match')); root.focus(); }
  search.input.addEventListener('input', () => find());
  for (const toggle of [search.matchCase, search.wholeWord, search.regexp]) toggle.addEventListener('click', () => find());
  search.next.onclick = () => find(true); search.previous.onclick = () => find(true, true); search.close.onclick = close;
  search.dom.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); find(true, e.shiftKey); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
  root.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && ['z','y'].includes(e.key.toLowerCase()) && !e.target.closest('input')) { e.preventDefault(); e.stopPropagation(); return; } if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); e.stopPropagation(); toggleFind(); } });
  function toggleFind() { search.dom.hidden = false; search.input.focus(); search.input.select(); return true; }
  for (const name of ['beforeinput', 'paste', 'drop', 'cut', 'dragstart']) article.addEventListener(name, e => { e.preventDefault(); e.stopPropagation(); });
  function render() {
    if (!active) return;
    const snapshot = session.snapshot(); if (revision === snapshot.revision) return;
    if (revision >= 0 && source === snapshot.editorText) { revision = snapshot.revision; return; }
    const wasTop = root.scrollTop <= 0;
    const anchor = revision >= 0 ? captureScrollAnchor() : undefined;
    revision = snapshot.revision; source = snapshot.editorText;
    disposeCode();
    const result = renderMarkdown(source, context); article.innerHTML = result.html;
    for (const paragraph of article.querySelectorAll('p')) {
      if (paragraph.querySelector('img') && !paragraph.textContent.trim()) paragraph.classList.add('paraflow-reading-standalone-image');
    }
    article.querySelectorAll('[data-md-task]').forEach(e => { e.setAttribute('role', 'checkbox'); e.setAttribute('aria-checked', String(e.dataset.mdTask === 'checked')); e.setAttribute('aria-readonly', 'true'); });
    article.querySelectorAll('[contenteditable]').forEach(e => e.removeAttribute('contenteditable'));
    article.querySelectorAll('input,textarea,select,button').forEach(e => { e.disabled = true; });
    paintCode();
    for (const element of article.querySelectorAll('[data-md-target]')) {
      const target = result.targets.get(element.dataset.mdTarget);
      const href = target?.kind === 'external' ? target.url : target?.kind === 'local' ? relative(target) : target?.kind === 'fragment' ? '#' + encodeURIComponent(target.fragment) : undefined;
      if (!href) continue;
      if (element.tagName === 'IMG') { element.src = new URL(href, document.body.dataset.resourceBase).href; }
      else { element.setAttribute('href', href); element.addEventListener('click', e => {
        e.preventDefault(); e.stopPropagation();
        if (href.startsWith('#')) { const id = decodeURIComponent(href.slice(1)); const target = document.getElementById('user-content-' + id) || document.getElementById(id); target?.scrollIntoView?.(); }
        else openLink?.(href);
      }); }
    }
    if (wasTop) root.scrollTop = 0;
    else if (anchor) applyAnchor(anchor, root.scrollLeft, root.scrollTop);
    if (!search.dom.hidden) find();
  }
  function topOffset() { const top = root.getBoundingClientRect().top; return +(anchors().find(e => e.getBoundingClientRect().bottom > top + 5)?.dataset.mdSourceFrom ?? selected.head); }
  function selectionChange() {
    const sel = document.getSelection(); if (!sel?.anchorNode || !article.contains(sel.anchorNode) || !article.contains(sel.focusNode)) return;
    const element = (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement)?.closest('[data-md-source-from]');
    const from = +(element?.dataset.mdSourceFrom ?? 0);
    selected = { anchor: from, head: from }; onSelection?.();
  }
  document.addEventListener('selectionchange', selectionChange);
  const unsubscribe = session.subscribe(() => { try { render(); } catch (e) { onError(e); } }); render();
  return { focus: async () => root.focus({ preventScroll: true }), prepareToLeave() {}, whenInputSettled() {}, destroy() { cancelPendingAnchor(); for (const name of scrollIntentEvents) root.removeEventListener(name, cancelPendingAnchor, true); article.removeEventListener('load', applyPendingAnchor, true); stopSettings(); unsubscribe(); disposeCode(); document.removeEventListener('selectionchange', selectionChange); search.destroy(); root.remove(); },
    setMode() {}, setActive(value) { active = value; if (active) render(); }, toggleFind, revision: () => revision, applyEdit: () => false,
    viewState: () => {
      const scrollAnchor = captureScrollAnchor();
      return { selection: selected, scrollTop: root.scrollTop, scrollLeft: root.scrollLeft, ...(scrollAnchor ? { scrollAnchor } : {}), topOffset: root.scrollTop <= 0 ? 0 : (scrollAnchor?.position ?? topOffset()) };
    },
    selectionText: () => { const s = document.getSelection(); return s && article.contains(s.anchorNode) && article.contains(s.focusNode) ? s.toString() : ''; },
    restoreEditingSelection(s) { selected = s; reveal(s.head); },
    restoreViewState(state) {
      if (state.selection) selected = state.selection;
      const left = state.scrollLeft ?? 0;
      if (state.scrollTop !== undefined && state.scrollTop <= 0) {
        cancelPendingAnchor();
        root.scrollTop = 0;
        root.scrollLeft = left;
        return;
      }
      const anchor = state.scrollAnchor ?? (state.topOffset !== undefined ? { position: state.topOffset, offset: 0 } : undefined);
      if (anchor) applyAnchor(anchor, left, state.scrollTop);
      else if (state.scrollTop !== undefined) { cancelPendingAnchor(); root.scrollTop = state.scrollTop; root.scrollLeft = left; }
      else if (state.selection) reveal(state.selection.head);
    },
  };
}
