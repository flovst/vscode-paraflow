export interface TableWrapPreference {
  get(): boolean;
  set(value: boolean): Promise<void>;
  subscribe(listener: () => void): () => void;
}
