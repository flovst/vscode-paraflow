import type { CoreAPI, EditorBinding, EditorSession, OpenLink, WikiSearch } from './core-types';
import type { ParaFlowMode, ViewPosition } from '../shared/modes';

/** One CM document for both editable modes; retain the reading DOM between visits. */
export class ModeViews {
  private editing?: EditorBinding;
  private reading?: EditorBinding;
  private current?: ParaFlowMode;
  private editHost: HTMLElement;
  private readHost: HTMLElement;
  constructor(parent: HTMLElement, private core: CoreAPI, private session: EditorSession,
    private report: (error: unknown) => void,
    private command: (command: 'save' | 'undo' | 'redo') => void,
    private selection: () => void, private open: OpenLink, private wikiSearch?: WikiSearch) {
    this.editHost = parent.ownerDocument.createElement('div');
    this.readHost = parent.ownerDocument.createElement('div');
    this.editHost.className = this.readHost.className = 'paraflow-mode-surface';
    parent.append(this.editHost, this.readHost);
  }
  show(mode: ParaFlowMode, view?: ViewPosition): EditorBinding {
    const wasEditing = this.current !== undefined && this.current !== 'ReadingView';
    if (this.current && this.current !== mode) {
      const leaving = wasEditing ? this.editHost : this.readHost;
      for (const video of leaving.querySelectorAll('video')) video.pause();
    }
    this.current = mode;
    this.editHost.hidden = mode === 'ReadingView';
    this.readHost.hidden = mode !== 'ReadingView';
    this.reading?.setActive?.(mode === 'ReadingView');
    if (mode === 'ReadingView') {
      this.reading ??= this.core.mountReading(this.readHost, this.session, this.report,
        () => { if (this.current === 'ReadingView') this.selection(); }, this.open);
      if (view) this.reading.restoreViewState(view);
      return this.reading;
    }
    const cmMode = mode === 'SourceMode' ? 'source' : 'live';
    if (!this.editing) this.editing = this.core.mount(cmMode, this.editHost, this.session,
      this.report, this.command, () => { if (this.current !== 'ReadingView') this.selection(); }, this.open, this.wikiSearch);
    else this.editing.setMode(cmMode);
    // setMode retains the exact source selection and its LP projection. Only
    // a trip through Reading supplies a different editor selection to restore.
    if (view) {
      const scrolled = (view.scrollTop ?? 0) > 0;
      const scrollOnly = {
        scrollTop: view.scrollTop,
        scrollLeft: view.scrollLeft,
        scrollAnchor: scrolled ? view.scrollAnchor : undefined,
        topOffset: scrolled ? view.topOffset : undefined,
      };
      this.editing.restoreViewState(wasEditing ? scrollOnly : view);
    }
    return this.editing;
  }
  destroy() { this.editing?.destroy(); this.reading?.destroy(); this.editHost.remove(); this.readHost.remove(); }
}
