import fs from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('..', import.meta.url)));
await fs.mkdir('dist', { recursive: true });
const codicons = Object.fromEntries(await Promise.all([
  'chevron-down', 'chevron-right', 'arrow-up', 'arrow-down', 'close',
  'list-selection', 'multiple-windows', 'replace', 'replace-all',
].map(async name => [name, 'data:image/svg+xml;base64,' + (await fs.readFile(`node_modules/@vscode/codicons/src/icons/${name}.svg`)).toString('base64')])));
const coreBuild = await build({
  entryPoints: ['build/core-entry.ts'], outfile: 'dist/editor-core.js', bundle: true,
  platform: 'browser', format: 'iife', globalName: 'ParaFlowEditor', target: 'es2022',
  sourcemap: 'external', treeShaking: true, logLevel: 'info', metafile: true,
  define: { searchIcons: JSON.stringify(codicons) },
});
const hostBuilds = await Promise.all([
  build({ entryPoints: ['build/mathjax.ts'], outfile: 'dist/mathjax.js', bundle: true, platform: 'browser', format: 'iife', globalName: 'ParaFlowMathJax', minify: true, target: 'es2022', metafile: true, logLevel: 'info' }),
  ...['mermaid', 'graphviz', 'echarts', 'abc'].map(name => build({ entryPoints: ['build/' + name + '-stage.ts'], outfile: 'dist/' + name + '.js', bundle: true, platform: 'browser', format: 'iife', globalName: 'ParaFlowDiagrams', minify: true, target: 'es2022', metafile: true, logLevel: 'info' })),
  build({ entryPoints: ['src/extension/extension.ts'], outfile: 'dist/extension.cjs', bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], target: 'node20', sourcemap: 'external', metafile: true, logLevel: 'info' }),
  build({ entryPoints: ['src/webview/main.ts'], outfile: 'dist/webview.js', bundle: true, platform: 'browser', format: 'iife', target: 'es2022', sourcemap: 'external', metafile: true, logLevel: 'info' }),
]);
await fs.copyFile('src/webview/style.css', 'dist/webview.css');
// Theme styles are compiled into editor-core.js. Only ship the runtime assets.
await fs.cp('themes/typora', 'dist/themes', {
  recursive: true,
  filter: file => !['source', 'provenance.json'].includes(path.basename(file)),
});
await fs.mkdir('dist/katex', { recursive: true });
await fs.copyFile('node_modules/katex/dist/katex.min.css', 'dist/katex/katex.min.css');
await fs.cp('node_modules/katex/dist/fonts', 'dist/katex/fonts', { recursive: true });
// Keep notices for every npm package actually traversed by the runtime bundles.
const packages = new Map();
for (const input of [coreBuild, ...hostBuilds].flatMap(result => Object.keys(result.metafile.inputs)).filter(value => value.includes('node_modules/'))) {
  let directory = path.dirname(path.resolve(input));
  while (directory !== path.dirname(directory)) {
    try {
      const manifest = JSON.parse(await fs.readFile(path.join(directory, 'package.json'), 'utf8'));
      if (manifest.name && manifest.version) { packages.set(`${manifest.name}@${manifest.version}`, { directory, manifest }); break; }
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    directory = path.dirname(directory);
  }
}
const codiconDirectory = path.resolve('node_modules/@vscode/codicons');
const codiconManifest = JSON.parse(await fs.readFile(path.join(codiconDirectory, 'package.json'), 'utf8'));
packages.set(`${codiconManifest.name}@${codiconManifest.version}`, { directory: codiconDirectory, manifest: codiconManifest });
// Combine identical notices once, retaining the list of covered packages.
const notices = new Map();
for (const [key, {directory, manifest}] of packages) {
  const files = (await fs.readdir(directory, { withFileTypes: true }))
    .filter(file => file.isFile() && /^(licen[cs]e|copying|notice)/i.test(file.name))
    .map(file => file.name);
  if (manifest.name === 'echarts') files.push('licenses/LICENSE-d3');
  if (manifest.name === 'abcjs' && files.includes('LICENSE.md') && files.includes('license.js'))
    files.splice(files.indexOf('license.js'), 1);
  const paths = files.length ? files.map(name => path.join(directory, name))
    : [path.join('vendor/licenses', manifest.name.replaceAll('/', '__') + '.txt')];
  for (const file of paths) {
    const body = (await fs.readFile(file, 'utf8')).replaceAll('\r\n', '\n').trim();
    if (!notices.has(body)) notices.set(body, []);
    notices.get(body).push(key);
  }
}
const sections = [await fs.readFile('THIRD-PARTY-NOTICES.md', 'utf8')];
for (const [body, names] of notices) sections.push(names.sort().join(', ') + '\n\n' + body);
await fs.writeFile('dist/THIRD-PARTY-NOTICES.txt', sections.join('\n\n---\n\n') + '\n');
console.log('Bundled notices for', packages.size, 'packages in', notices.size, 'groups.');
