import { attachmentUrl, createFileTransfers } from '../src/webview/attachments';
import { renderDiagram } from './mermaid';
import { wikiCompletion } from '../src/webview/wiki-completion';
export { configureAppearance } from './appearance';
import { htmlPreviewRenderer } from '../core/editor/features/htmlBlockPresentation';
import { renderHtmlPreview } from './reading';
export { mountReading } from './reading';
import { mountCodeMirrorView } from '../core/editor/codeMirrorView';
import { createHostView } from '../src/webview/core-view';
import type { CoreAPI } from '../src/webview/core-types';
import { editorDisplay } from './preferences';
import { resolveMarkdownTarget, relativeMarkdownTarget, type ResourceContext } from '../core/preview/resourceResolver';

export const transfers = createFileTransfers();
export const mount: CoreAPI['mount'] = (mode, parent, session, onError, command, onSelection, openLink, wikiSearch) => {
  // The core's HTML table admission requires a resource context even for plain
  // text cells. Keep paths relative to the workspace; VS Code opens the URI.
  const resources: ResourceContext = {
    rootPath: '/', currentRelativePath: document.body.dataset.notePath || 'document.md',
    policy: { caseSensitive: true }, absolutePath: (_root, relative) => '/' + relative,
  };
  const local = (relative: string, fragment?: string) => relativeMarkdownTarget(resources.currentRelativePath, relative, resources.policy) + (fragment ? '#' + encodeURIComponent(fragment) : '');
  const binding = mountCodeMirrorView(mode, document, parent, session, onError, {
    nativeFind: document.body.dataset.nativeFind === 'true',
    editorDisplay, renderDiagram,
    hostExtensions: [transfers.extension, wikiSearch ? wikiCompletion(wikiSearch) : [],
      htmlPreviewRenderer.of(source => renderHtmlPreview(source, resources, openLink))],
    confirmMerge: () => document.body.dataset.confirmMerge !== 'false',
    htmlTableResources: resources,
    ...(openLink ? { links: {
      resolveResource: source => resolveMarkdownTarget(source, resources),
      openWiki: target => openLink(target, true),
      resolveLocalMarkdown: relative => ({ kind: 'ready', noteId: relative }),
      openExternal: openLink,
      openLocalFile: absolute => openLink(local(absolute.slice(1))),
      openNote: (relative, fragment, isCurrent) => { if (isCurrent()) openLink(local(relative, fragment)); },
      statusText: status => status.kind === 'fragment-missing' ? `未找到标题：${status.fragment}` : '未找到链接目标',
      isCurrent: () => parent.isConnected && !document.hidden,
    } } : {}),
    livePreview: {
      imageUri(source) {
        try {
          if (/^(https?:|data:image\/)/i.test(source)) return source;
          if (/^[a-z][a-z\d+.-]*:/i.test(source)) return undefined;
          return attachmentUrl(source);
        } catch { return undefined; }
      },
    },
    createView(config) {
      return createHostView(config, command, onSelection, document.body.dataset.nativeFind === 'true');
    },
  });
  let pendingSelection: { anchor: number; head: number } | undefined;
  return { ...binding,
    focus() {
      if (pendingSelection) { const selection = pendingSelection; pendingSelection = undefined; binding.restoreEditingSelection(selection); }
      return binding.focus();
    },
    viewState() { const value = binding.viewState(); return { ...value, topOffset: value.scrollTop > 0 ? (value.scrollAnchor?.position ?? value.selection.head) : 0 }; },
    revealSourceRange(target) {
      if (typeof target !== 'number') pendingSelection = undefined;
      binding.revealSourceRange(target);
    },
    restoreViewState(value) {
      const atTop = value.scrollTop !== undefined && value.scrollTop <= 0;
      const scrollAnchor = atTop ? undefined : (value.scrollAnchor ?? (value.topOffset !== undefined ? { position: value.topOffset, offset: 0 } : undefined));
      binding.restoreViewState({ ...value, scrollAnchor });
      if (value.selection) pendingSelection = binding.viewState().selection;
    },
  };
};
