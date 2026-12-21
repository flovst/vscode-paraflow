import type { ViewPosition } from '../shared/modes';
import type { EditorSession, SourceChange } from '../../core/editor/session';
export type { EditorSession, SessionSnapshot, SourceChange } from '../../core/editor/session';
export interface EditorBinding {
  focus(): Promise<void>;
  navigateFragment?(fragment: string): void;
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
  configureAppearance(theme: string, settings?: Record<string, unknown>): void;
  mountReading(parent: HTMLElement, session: EditorSession, onError: (error: unknown) => void, onSelection: () => void, openLink: (href: string) => void): EditorBinding;
  mount(mode: 'source' | 'live', parent: HTMLElement, session: EditorSession, onError: (error: unknown) => void, command: (command: 'save' | 'undo' | 'redo') => void, onSelection?: (selection: { anchor: number; head: number }) => void, openLink?: (href: string) => void): EditorBinding;
}
