import type { ViewPosition } from '../shared/modes';
export interface SourceChange { from: number; to: number; insert: string }
export interface SessionSnapshot { editorText: string; text: string; lineSeparator: '\n'; revision: number; editingEnabled: boolean }
export interface EditorSession {
  snapshot(): SessionSnapshot;
  subscribe(listener: (snapshot: SessionSnapshot) => void): () => void;
  apply(changes: readonly SourceChange[]): void;
  assertCanApply(changes: readonly SourceChange[]): void;
  requestAutomaticSave(): Promise<string>;
}
export interface EditorBinding {
  focus(): Promise<void>;
  prepareToLeave(): void | Promise<void>;
  whenInputSettled(): void | Promise<void>;
  restoreEditingSelection(selection: { anchor: number; head: number }): void;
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
