import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Window } from 'happy-dom';

const result = await build({ entryPoints: ['build/mermaid-stage.ts'], bundle: true, format: 'iife', globalName: 'Stage', write: false });
const window = new Window({ url: 'https://paraflow.test/', settings: { enableJavaScriptEvaluation: true, disableCSSFileLoading: true, suppressInsecureJavaScriptEnvironmentWarning: true } });
const stage = window.eval(result.outputFiles[0].text + '\nStage;');
const svg = window.document.createElementNS('http://www.w3.org/2000/svg', 'svg');
svg.innerHTML = '<defs><filter id="shadow"></filter></defs><g filter="url(#shadow)" style="filter: drop-shadow(1px 1px 1px #000)"></g>';
stage.removeMermaidShadows(svg);
assert.equal(svg.querySelector('[filter]'), null);
assert.equal(svg.querySelector('g').style.filter, '');
await window.happyDOM.close();
console.log('Mermaid shadow cleanup passed');
