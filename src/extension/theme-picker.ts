import * as vscode from 'vscode';

export type AppearanceKey = 'theme' | 'appearance.colorScheme';

export async function chooseAppearance(
  document: vscode.TextDocument, key: AppearanceKey, isActive: () => boolean,
  preview: (value?: string) => void,
) {
  const zh = vscode.env.language.toLowerCase().startsWith('zh');
  const follow = zh ? '跟随 VS Code' : 'Follow VS Code';
  const schemes = { auto: follow, light: zh ? '浅色' : 'Light', dark: zh ? '深色' : 'Dark' };
  const themes = { vscode: 'VS Code', github: 'GitHub', newsprint: 'Newsprint', night: 'Night', pixyll: 'Pixyll', whitey: 'Whitey' };
  const isTheme = key === 'theme';
  const config = vscode.workspace.getConfiguration('paraflow', document);
  const current = config.get<string>(key);
  const variant = schemes[config.get<keyof typeof schemes>('appearance.colorScheme', 'auto')];
  const items = Object.entries(isTheme ? themes : schemes).map(([value, name]) => ({
    value,
    label: value === current ? '$(check) ' + name : name,
    description: !isTheme ? undefined : value === 'night' ? schemes.dark : value === 'vscode' ? follow : variant,
  }));
  items.sort((a, b) => Number(b.value === current) - Number(a.value === current));
  try {
    const picked = await vscode.window.showQuickPick(items, {
      title: isTheme ? (zh ? 'ParaFlow 正文主题' : 'ParaFlow Content Theme')
        : (zh ? 'ParaFlow 正文配色' : 'ParaFlow Content Color Scheme'),
      placeHolder: isTheme ? (zh ? '移动选择预览主题，按 Enter 应用' : 'Move to preview a theme, press Enter to apply')
        : 'GitHub · Newsprint · Pixyll · Whitey',
      onDidSelectItem: item => { if (isActive()) preview(items.find(choice => choice === item)?.value); },
    });
    if (!picked || !isActive() || picked.value === current) return;
    const scope = config.inspect(key);
    const target = scope?.workspaceFolderValue !== undefined && vscode.workspace.workspaceFile
      ? vscode.ConfigurationTarget.WorkspaceFolder : scope?.workspaceValue !== undefined
      ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
    await config.update(key, picked.value, target);
  } finally {
    preview();
  }
}
