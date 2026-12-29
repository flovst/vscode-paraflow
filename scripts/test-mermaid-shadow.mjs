import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Window } from 'happy-dom';

const window = new Window({ url: 'https://paraflow.test/', settings: { enableJavaScriptEvaluation: true, disableCSSFileLoading: true, suppressInsecureJavaScriptEnvironmentWarning: true } });
const stage = window.eval(await readFile('dist/mermaid.js', 'utf8') + '\nParaFlowDiagrams;');
const svg = window.document.createElementNS('http://www.w3.org/2000/svg', 'svg');
svg.innerHTML = '<defs><filter id="shadow"></filter></defs><rect filter="url(#contrast)"></rect><g filter="url(#shadow)" style="filter: drop-shadow(1px 1px 1px #000)"></g>';
stage.removeMermaidShadows(svg);
assert.equal(svg.querySelector('g').hasAttribute('filter'), false);
assert.equal(svg.querySelector('rect').getAttribute('filter'), 'url(#contrast)');
assert.equal(svg.querySelector('g').style.filter, '');
const charts = window.eval(await readFile('dist/echarts.js', 'utf8') + '\nParaFlowDiagrams;');
const pie = {type:'pie',data:[1,2]};
for (const series of [[{type:'typo'}], [pie,{type:'typo'}]]) {
  assert.equal(await charts.render(JSON.stringify({series}),false),null,'an unknown series must not render a blank or partial chart');
}
assert.match(await charts.render(JSON.stringify({series:pie}),true), /^data:image\/svg\+xml/);
await window.happyDOM.close();
console.log('Mermaid shadows and ECharts series validation passed');
