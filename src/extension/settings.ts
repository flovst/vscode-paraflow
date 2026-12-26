import * as vscode from 'vscode';
type Value = number | boolean | string | null;
interface Setting {
  default: Value;
  enum?: Value[];
  type: string | string[];
  minimum?: number;
  maximum?: number;
  pattern?: string;
}

function valid(value: unknown, rule: Setting): value is Value {
  if (value === null) return rule.default === null;
  if (rule.enum) return rule.enum.includes(value as Value);
  if (typeof value === 'number') return Number.isFinite(value) && rule.minimum !== undefined &&
    value >= rule.minimum && value <= rule.maximum! && (!rule.type.includes('integer') || Number.isInteger(value));
  return typeof value === typeof rule.default && (!rule.pattern || new RegExp(rule.pattern).test(String(value)));
}

// Use exactly the defaults, ranges and choices contributed to native Settings.
export function readSettings(extension: vscode.Extension<unknown>, document: vscode.TextDocument) {
  const groups: {properties: Record<string, Setting>}[] = extension.packageJSON.contributes.configuration;
  const config = vscode.workspace.getConfiguration('paraflow', document);
  const settings: Record<string, Value> = {};
  for (const group of groups) for (const [name, rule] of Object.entries(group.properties)) {
    const key = name.slice('paraflow.'.length);
    if (key.startsWith('external.') || key.startsWith('attachments.') || key.startsWith('mode.') || key.startsWith('statistics.')) continue;
    const raw = config.get(key);
    settings[key] = valid(raw, rule) ? raw : rule.default;
  }
  const tab = vscode.workspace.getConfiguration('editor', document).get<number>('tabSize');
  const kind = vscode.window.activeColorTheme.kind;
  settings['host.dark'] = kind === vscode.ColorThemeKind.Dark || kind === vscode.ColorThemeKind.HighContrast;
  settings['source.tabSize'] ??= tab && Number.isInteger(tab) ? Math.min(8, Math.max(1,tab)) : 4;
  return { type: 'appearance', theme: settings.theme, settings };
}
