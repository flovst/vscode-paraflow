export const contextActions = [
  'bold', 'italic', 'strikethrough', 'highlight', 'inline-code', 'clear-formatting',
  'heading-0', 'heading-1', 'heading-2', 'heading-3', 'heading-4', 'heading-5', 'heading-6',
  'bullet-list', 'ordered-list', 'task', 'blockquote',
  'insert-link', 'insert-wiki-link', 'insert-image', 'insert-table', 'insert-code-block', 'insert-math-block',
  'open-link', 'copy-link', 'open-image', 'copy-image', 'copy-code', 'copy-selection', 'change-callout', 'toggle-callout',
] as const;
export type ContextAction = typeof contextActions[number];
export interface ContextCommand {
  type: 'contextCommand';
  id: string;
  action: ContextAction;
  argument?: string;
}
