declare module 'css-tree/parser' { export { parse as default } from 'css-tree'; }
declare module 'css-tree/generator' { export { generate as default } from 'css-tree'; }
declare module 'css-tree/walker' { export { walk as default } from 'css-tree'; }
declare module 'css-tree/utils' { export { ident } from 'css-tree'; }
declare module 'css-tree/tokenizer' {
  export const tokenTypes: Record<string, number>;
  export function tokenize(source: string, onToken: (type: number) => void): void;
}
