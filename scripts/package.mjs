import { createVSIX } from '@vscode/vsce';
import fs from 'node:fs/promises';
await import('../build/build.mjs');
const manifest = JSON.parse(await fs.readFile('package.json', 'utf8'));

// GitHub embeds the standalone attachment URL. Marketplace already renders
// the preceding video tag, so only remove the paired line from the VSIX.
const readme = await fs.readFile('README.md', 'utf8');
const readmePath = 'dist/marketplace.md';
const pairedVideo = /^(<video\b[^>\r\n]*><\/video>)[ \t]*\r?\n(?:[ \t]*\r?\n)*https:\/\/github\.com\/user-attachments\/assets\/[\da-f-]+[ \t]*(?=\r?$)/gim;
await fs.writeFile(readmePath, readme.replace(pairedVideo, '$1'));
await createVSIX({
  cwd: process.cwd(), packagePath: `dist/paraflow-${manifest.version}.vsix`,
  dependencies: false, readmePath, githubBranch: 'main',
});
