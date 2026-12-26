import { createVSIX } from '@vscode/vsce';
import fs from 'node:fs/promises';
await import('../build/build.mjs');
const manifest = JSON.parse(await fs.readFile('package.json', 'utf8'));

await createVSIX({
  cwd: process.cwd(), packagePath: `dist/paraflow-${manifest.version}.vsix`,
  dependencies: false, githubBranch: 'main',
});
