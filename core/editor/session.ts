export interface SourceChange {
  from: number;
  to: number;
  insert: string;
}

export interface SessionSnapshot {
  editorText: string;
  text: string;
  lineSeparator: "\n";
  revision: number;
  editingEnabled: boolean;
  sourceChange?: {
    baseRevision: number;
    revision: number;
    changes: readonly SourceChange[];
  };
}

export interface EditorSession {
  snapshot(): SessionSnapshot;
  subscribe(listener: (snapshot: SessionSnapshot) => void): () => void;
  apply(changes: readonly SourceChange[]): void;
  assertCanApply(changes: readonly SourceChange[]): void;
  requestAutomaticSave(): Promise<string>;
}
