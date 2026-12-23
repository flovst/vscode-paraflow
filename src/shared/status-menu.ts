export interface StatusMenu {
  type: 'statusMenu';
  id: string;
  kind: 'mode' | 'statistics';
  title: string;
  items: { id: string; label: string; detail?: string; checked: boolean }[];
}

export interface StatusMenuAction { type: 'statusMenuAction'; id: string; item?: string }
