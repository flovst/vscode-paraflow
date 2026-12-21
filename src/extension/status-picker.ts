import type { QuickPick, QuickPickItem } from 'vscode';

export interface StatusChoice extends QuickPickItem {
  id: string;
  checked: boolean;
}

/** Let the workbench place the menu independently of the active editor's bounds. */
export function showStatusPicker(
  picker: QuickPick<StatusChoice>, title: string, items: StatusChoice[],
  accept: (id: string) => void, closed: () => void,
) {
  picker.title = title;
  picker.items = items.map(item => item.checked ? { ...item, label: '$(check) ' + item.label } : item);
  picker.activeItems = picker.items.filter(item => item.checked);
  picker.onDidAccept(() => {
    const item = picker.selectedItems[0] ?? picker.activeItems[0];
    if (!item) return;
    picker.hide();
    accept(item.id);
  });
  picker.onDidHide(() => {
    closed();
    picker.dispose();
  });
  picker.show();
}
