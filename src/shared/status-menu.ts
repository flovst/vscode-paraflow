import type { Statistics } from './statistics';

export function statisticUnits(total: Statistics, zh: boolean) {
  if (zh) return { characters: '字符', words: '词', lines: '行', minutes: '分钟' };
  return {
    characters: total.characters === 1 ? 'Character' : 'Characters',
    words: total.words === 1 ? 'Word' : 'Words',
    lines: total.lines === 1 ? 'Line' : 'Lines',
    minutes: total.minutes === 1 ? 'Minute' : 'Minutes',
  };
}

export interface StatusMenu {
  type: 'statusMenu';
  id: string;
  kind: 'mode' | 'statistics';
  title: string;
  items: { id: string; label: string; detail?: string; checked: boolean }[];
}

export interface StatusMenuAction { type: 'statusMenuAction'; id: string; item?: string }
