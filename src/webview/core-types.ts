import type { ViewPosition } from '../shared/modes';
import type { EditorSession, SourceChange } from '../../core/editor/session';
export type { EditorSession, SessionSnapshot, SourceChange } from '../../core/editor/session';
import type { WikiSuggestion } from '../../core/preview/wikiIndex';
export type OpenLink = (href: string, wiki?: boolean) => void;
export type WikiSearch = (query: string) => Promise<WikiSuggestion[]>;
export interface EditorBinding extends Partial<Pick<import('../../core/editor/codeMirrorView').CodeMirrorViewBinding,
  'contextState' | 'selection' | 'insertTable' | 'runCommand' | 'canEditInlineMarkdown'>> {
  focus(): Promise<void>;
  navigateFragment?(fragment: string): void;
  revealSourceRange(target: number | ViewPosition['selection']): void;
  prepareToLeave(): void | Promise<void>;
  whenInputSettled(): void | Promise<void>;
  restoreEditingSelection(selection: { anchor: number; head: number }, history?: { before: string }): void;
  destroy(): void;
  setMode(mode: 'source' | 'live'): void;
  setActive?(active: boolean): void;
  toggleFind(): boolean;
  revision(): number;
  applyEdit(edit: SourceChange, expectedRevision: number): boolean;
  viewState(): ViewPosition;
  selectionText?(): string;
  restoreViewState(state: Partial<ViewPosition>): void;
}
export interface CoreAPI {
  transfers: Omit<ReturnType<typeof import('./attachments').createFileTransfers>, 'extension'>;
  configureAppearance(theme: string, settings?: Record<string, unknown>): void;
  mountReading(parent: HTMLElement, session: EditorSession, onError: (error: unknown) => void, onSelection: () => void, openLink: OpenLink): EditorBinding;
  mount(mode: 'source' | 'live', parent: HTMLElement, session: EditorSession, onError: (error: unknown) => void, command: (command: 'save' | 'undo' | 'redo') => void, onSelection?: (selection: { anchor: number; head: number }) => void, openLink?: OpenLink, wikiSearch?: WikiSearch): EditorBinding;
}
