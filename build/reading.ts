import { renderDiagram } from './mermaid';
import { attachmentUrl } from '../src/webview/attachments';
import { editorDisplay } from './preferences';
import { createCalloutIcon } from '../core/editor/features/callout/appearance';
import type { CoreAPI, OpenLink } from '../src/webview/core-types';
import type { ViewPosition } from '../src/shared/modes';
import { codeDisplayOptions } from '../core/editor/displayPreference';
import { READING_HEADING_ID_PREFIX, renderMarkdown, type MarkdownRenderContext } from '../core/preview/markdownRenderer';
import { parseMarkdownFragment } from '../core/editor/links/fragments';
import { READING_VIEW_CSS } from '../core/preview/styles';
import { relativeMarkdownTarget } from '../core/preview/resourceResolver';
import { createDocumentSearchBar, isPressed } from '../core/editor/documentSearchBar';
import { SearchQuery } from '@codemirror/search';
import { EditorState } from '@codemirror/state';
import { createCodeBlockDisplay } from '../core/preview/codeBlockDisplay';

function bindTargets(article: HTMLElement, result: ReturnType<typeof renderMarkdown>, context: MarkdownRenderContext,
  openLink?: OpenLink, fragmentTarget?: (fragment: string, encoded: string) => HTMLElement | null | undefined) {
  const document = article.ownerDocument;
  const relative = (target: { relativePath: string; fragment?: string }) => relativeMarkdownTarget(context.currentRelativePath, target.relativePath, context.policy) + (target.fragment ? '#' + encodeURIComponent(target.fragment) : '');
  for (const element of article.querySelectorAll<HTMLElement>('[data-md-target]')) {
    const target = result.targets.get(element.dataset.mdTarget!);
    const href = target?.kind === 'wiki' ? '#' + encodeURIComponent(target.target) : target?.kind === 'external' ? target.url : target?.kind === 'local' ? relative(target) : target?.kind === 'fragment' ? '#' + encodeURIComponent(target.fragment) : undefined;
    if (!target || !href) continue;
    if (element.tagName === 'IMG' || element.tagName === 'VIDEO') {
      element.dataset.paraflowPath = href;
      element.setAttribute('src', attachmentUrl(href));
    }
    else { element.setAttribute('href', href); element.addEventListener('click', e => {
      e.preventDefault(); e.stopPropagation();
      if (target.kind === 'fragment' && fragmentTarget) fragmentTarget(target.fragment, href.slice(1))?.scrollIntoView();
      else if (target.kind === 'wiki') openLink?.(target.target, true);
      else openLink?.(href);
    });
      element.dataset.paraflowLink = target.kind === 'wiki' ? target.target : href;
    }
  }
}

// Render mixed HTML widgets through the same sanitized pipeline as ReadingView.
export function renderHtmlPreview(source: string, context: MarkdownRenderContext, openLink?: OpenLink) {
  const holder = document.createElement('div');
  const result = renderMarkdown(source, { ...context, blockDisplay: editorDisplay.get() });
  holder.innerHTML = result.html;
  bindTargets(holder, result, context, openLink);
  return holder.firstElementChild as HTMLElement | null;
}

// Reuse the upstream sanitized renderer, source anchors, search UI and CM query engine.
export const mountReading: CoreAPI['mountReading'] = (parent, session, onError, onSelection, openLink) => {
  const document = parent.ownerDocument;
  const root = document.createElement('section'); root.className = 'paraflow-reading'; root.tabIndex = 0;
  root.setAttribute('role', 'document'); root.setAttribute('aria-label', 'ReadingView');
  const style = document.createElement('style'); style.textContent = `@scope (.paraflow-reading) { ${READING_VIEW_CSS.replaceAll(':root', ':scope')} }`;
  if (document.documentElement.dataset.paraflowTheme) root.dataset.paraflowTheme = document.documentElement.dataset.paraflowTheme;
  const article = document.createElement('article');
  function applyBlockStyles() {
    const display = editorDisplay.get();
    article.dataset.paraflowImageCenter = String(display.imageCenter);
    article.dataset.paraflowCalloutStyle = display.calloutStyle;
  }
  applyBlockStyles();
  const search = createDocumentSearchBar(document, onError); search.dom.hidden = true;
  const excerpt = document.createElement('pre'); excerpt.className = 'reading-search-source'; excerpt.hidden = true;
  root.append(style, search.dom, excerpt, article); parent.append(root);
  let source = '', revision = -1, selected = { anchor: 0, head: 0 }, index = -1;
  let matches: ViewPosition['selection'][] = [];
  let disposeCode = () => {};
  let options = codeDisplayOptions(editorDisplay.get());
  let renderedMath = editorDisplay.get().math;
  function paintCode() {
    disposeCode = createCodeBlockDisplay(article, options, text => navigator.clipboard.writeText(text), onError, renderDiagram);
  }
  const stopSettings = editorDisplay.subscribe(() => {
    applyBlockStyles();
    const next = codeDisplayOptions(editorDisplay.get());
    if (renderedMath !== editorDisplay.get().math) {
      options = next;
      render();
    } else if (JSON.stringify(options) !== JSON.stringify(next)) {
      options = next;
      disposeCode();
      paintCode();
    }
  });
  let active = true;
  const context: MarkdownRenderContext = { rootPath: '/', currentRelativePath: document.body.dataset.notePath || 'document.md', policy: { caseSensitive: true }, absolutePath: (_root, relative) => '/' + relative,
    viewportAnchors: true, locale: document.documentElement.lang.startsWith('zh') ? 'zh-CN' : 'en-US' };
  function fragmentTarget(fragment: string, encoded: string) {
    if (!fragment) return;
    const byId = (id: string) => {
      const target = document.getElementById(id);
      return article.contains(target) ? target : null;
    };
    // GFM footnote IDs keep percent escapes. Prefer the exact rendered ID over a heading slug.
    const exact = byId(encoded) || (fragment !== encoded && byId(fragment)) || byId(READING_HEADING_ID_PREFIX + fragment);
    if (exact) return exact;
    const { block, name } = parseMarkdownFragment(fragment);
    if (!block && name && name !== fragment) return byId(READING_HEADING_ID_PREFIX + name);
  }
  const anchors = () => [...article.querySelectorAll<HTMLElement>('[data-md-source-from]')];
  type Anchor = NonNullable<ViewPosition['scrollAnchor']>;
  let pendingAnchor: (Anchor & { left: number }) | undefined;
  function locate(offset: number) {
    const blocks = anchors();
    const length = (block: HTMLElement) => Number(block.dataset.mdSourceTo) - Number(block.dataset.mdSourceFrom);
    return blocks.filter(e => Number(e.dataset.mdSourceFrom) <= offset && offset <= Number(e.dataset.mdSourceTo))
      .sort((a,b) => length(a) - length(b))[0] || blocks.find(e => Number(e.dataset.mdSourceFrom) >= offset) || article.lastElementChild;
  }
  function locateVisible(position: number) {
    let best, bestDistance = Infinity, bestLength = Infinity;
    for (const block of anchors()) {
      if (root.clientHeight && !block.getBoundingClientRect().height) continue;
      const from = Number(block.dataset.mdSourceFrom);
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
      const anchor = { position: Number(block.dataset.mdSourceFrom), offset: rect.top - top };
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
  function applyAnchor(anchor: Anchor, left = 0, fallbackScrollTop?: number) {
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
  let marked: HTMLElement | undefined, outlined: Element | undefined;
  function clearMatch() {
    excerpt.hidden = true;
    excerpt.replaceChildren();
    if (marked) {
      const parent = marked.parentNode;
      marked.replaceWith(...marked.childNodes);
      parent?.normalize();
      marked = undefined;
    }
    outlined?.classList.remove('reading-search-match');
    outlined = undefined;
  }
  function reveal(offset: number, highlight = true) {
    cancelPendingAnchor();
    const block = locate(offset); if (!block) return;
    for (let e: Element | null = block; e && e !== article; e = e.parentElement) if (e.tagName === 'DETAILS') e.setAttribute('open', '');
    if (highlight) {
      outlined?.classList.remove('reading-search-match');
      outlined = block;
      outlined.classList.add('reading-search-match');
    }
    block.scrollIntoView?.({ block: 'center' });
    return block;
  }
  // Mark only literal text with a known source position. A URL can have the same
  // spelling as its label. Never guess which occurrence a rendered string came from.
  function markText(block: Element, from: number, to: number) {
    for (const parent of [block, ...block.querySelectorAll('[data-md-text-starts]')]) {
      const starts = parent.getAttribute('data-md-text-starts')?.split(',').map(Number);
      let index = 0;
      for (const node of parent.childNodes) {
        if (node.nodeType !== 3) continue;
        const at = starts ? starts[index++] : Number(parent.getAttribute('data-md-source-from') ?? -1);
        const text = node.textContent ?? '';
        if (at < 0 || from < at || to > at + text.length || text !== source.slice(at, at + text.length)) continue;
        marked = document.createElement('mark');
        marked.className = 'paraflow-source-hit';
        marked.textContent = text.slice(from - at, to - at);
        node.replaceWith(text.slice(0, from - at), marked, text.slice(to - at));
        marked.scrollIntoView?.({ block: 'center' });
        return true;
      }
    }
    return false;
  }
  function showMatch(selection: ViewPosition['selection'], external = false) {
    clearMatch();
    selected = selection;
    const from = Math.min(selected.anchor, selected.head), to = Math.max(selected.anchor, selected.head);
    const block = reveal(from, false);
    const inline = external && (from === to || (block && markText(block, from, to)));
    if (!inline) {
      outlined = block;
      outlined?.classList.add('reading-search-match');
      const mark = document.createElement('mark');
      mark.textContent = source.slice(from, to) || '↵';
      if (external) mark.className = 'paraflow-source-hit';
      excerpt.replaceChildren(source.slice(Math.max(0, from - 35), from), mark, source.slice(to, to + 35));
      excerpt.hidden = false;
      excerpt.scrollLeft = Math.max(0, mark.offsetLeft - excerpt.clientWidth / 3);
    }
    onSelection?.();
  }
  function find(navigate = false, backwards = false) {
    const query = new SearchQuery({ search: search.input.value, caseSensitive: isPressed(search.matchCase), wholeWord: isPressed(search.wholeWord), regexp: isPressed(search.regexp) });
    matches = [];
    if (query.valid && search.input.value) {
      const cursor = query.getCursor(EditorState.create({ doc: source }));
      for (let match = cursor.next(); !match.done; match = cursor.next())
        matches.push({ anchor: match.value.from, head: match.value.to });
    }
    index = matches.length ? (navigate ? (index + (backwards ? -1 : 1) + matches.length) % matches.length : 0) : -1;
    search.showResult(index + 1, matches.length, !query.valid);
    if (index >= 0) showMatch(matches[index]);
    else clearMatch();
  }
  function close() { search.dom.hidden = true; clearMatch(); root.focus(); }
  root.addEventListener('click', () => { if (search.dom.hidden && (marked || outlined || !excerpt.hidden)) clearMatch(); });
  search.input.addEventListener('input', () => find());
  for (const toggle of [search.matchCase, search.wholeWord, search.regexp]) toggle.addEventListener('click', () => find());
  search.next.onclick = () => find(true); search.previous.onclick = () => find(true, true); search.close.onclick = close;
  search.dom.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); find(true, e.shiftKey); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
  root.addEventListener('keydown', e => {
    if (e.key === 'Escape' && search.dom.hidden) clearMatch();
    if (!(e.ctrlKey || e.metaKey)) return;
    const key = e.key.toLowerCase();
    if (key === 'f' && !e.shiftKey && !e.altKey && !e.isComposing) { e.preventDefault(); e.stopPropagation(); toggleFind(); }
    else if ((key === 'z' || key === 'y') && e.target !== search.input) { e.preventDefault(); e.stopPropagation(); }
  });
  function toggleFind() { if (search.dom.hidden) clearMatch(); search.dom.hidden = false; search.input.focus(); search.input.select(); return true; }
  for (const name of ['beforeinput', 'paste', 'drop', 'cut', 'dragstart']) article.addEventListener(name, e => { e.preventDefault(); e.stopPropagation(); });
  function render() {
    if (!active) return;
    const snapshot = session.snapshot();
    const blockDisplay = editorDisplay.get();
    if (renderedMath === blockDisplay.math && revision >= 0 &&
        (revision === snapshot.revision || source === snapshot.editorText)) {
      revision = snapshot.revision;
      return;
    }
    const wasTop = root.scrollTop <= 0;
    const anchor = revision >= 0 ? captureScrollAnchor() : undefined;
    clearMatch();
    revision = snapshot.revision; source = snapshot.editorText;
    disposeCode();
    const result = renderMarkdown(source, { ...context, blockDisplay }); article.innerHTML = result.html;
    renderedMath = blockDisplay.math;
    for (const card of article.querySelectorAll<HTMLElement>('[data-md-callout-kind]')) {
      card.querySelector('.paraflow-reading-callout-icon-slot')?.append(createCalloutIcon(document, card.dataset.mdCalloutKind!));
    }
    for (const paragraph of article.querySelectorAll('p')) {
      if (paragraph.querySelector('img') && !paragraph.textContent.trim()) paragraph.classList.add('paraflow-reading-standalone-image');
    }
    article.querySelectorAll<HTMLElement>('[data-md-task]').forEach(e => { e.setAttribute('role', 'checkbox'); e.setAttribute('aria-checked', String(e.dataset.mdTask === 'checked')); e.setAttribute('aria-readonly', 'true'); });
    article.querySelectorAll('[contenteditable]').forEach(e => e.removeAttribute('contenteditable'));
    article.querySelectorAll('input,textarea,select,button').forEach(e => e.setAttribute('disabled', ''));
    paintCode();
    bindTargets(article, result, context, openLink, fragmentTarget);
    if (wasTop) root.scrollTop = 0;
    else if (anchor) applyAnchor(anchor, root.scrollLeft, root.scrollTop);
    if (!search.dom.hidden) find();
  }
  function topOffset() { const top = root.getBoundingClientRect().top; return +(anchors().find(e => e.getBoundingClientRect().bottom > top + 5)?.dataset.mdSourceFrom ?? selected.head); }
  function selectionChange() {
    const sel = document.getSelection(); if (!sel?.anchorNode || !article.contains(sel.anchorNode) || !article.contains(sel.focusNode)) return;
    const element = (sel.anchorNode.nodeType === 1 ? sel.anchorNode as Element : sel.anchorNode.parentElement)?.closest<HTMLElement>('[data-md-source-from]');
    const from = +(element?.dataset.mdSourceFrom ?? 0);
    selected = { anchor: from, head: from }; onSelection?.();
  }
  document.addEventListener('selectionchange', selectionChange);
  const unsubscribe = session.subscribe(() => { try { render(); } catch (e) { onError(e); } }); render();
  return { focus: async () => root.focus({ preventScroll: true }), prepareToLeave() {}, whenInputSettled() {}, destroy() { cancelPendingAnchor(); for (const name of scrollIntentEvents) root.removeEventListener(name, cancelPendingAnchor, true); article.removeEventListener('load', applyPendingAnchor, true); stopSettings(); unsubscribe(); disposeCode(); document.removeEventListener('selectionchange', selectionChange); search.destroy(); root.remove(); },
    setMode() {}, setActive(value) { active = value; if (active) render(); else if (search.dom.hidden) clearMatch(); }, toggleFind, revision: () => revision, applyEdit: () => false,
    revealSourceRange(target) {
      if (typeof target === 'number') { reveal(target, false); return; }
      search.dom.hidden = true;
      showMatch(target, true);
    },
    navigateFragment(fragment: string) {
      clearMatch();
      cancelPendingAnchor();
      fragmentTarget(fragment, encodeURIComponent(fragment))?.scrollIntoView();
    },
    viewState: () => {
      const scrollAnchor = captureScrollAnchor();
      return { selection: selected, scrollTop: root.scrollTop, scrollLeft: root.scrollLeft, ...(scrollAnchor ? { scrollAnchor } : {}), topOffset: root.scrollTop <= 0 ? 0 : (scrollAnchor?.position ?? topOffset()) };
    },
    selectionText: () => { const s = document.getSelection(); return s && article.contains(s.anchorNode) && article.contains(s.focusNode) ? s.toString() : ''; },
    restoreEditingSelection(s) { clearMatch(); selected = s; reveal(s.head); },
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
};
