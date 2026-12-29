// abcjs's visual entry excludes the synthesizer and audio controls.
import renderAbc from 'abcjs/src/api/abc_tunebook_svg';
import { stage } from './diagram-stage';

export const render = stage((source, dark) => {
  if (!/^K:\s*\S/m.test(source)) throw Error('Missing ABC key.');
  const target = document.createElement('div');
  document.body.append(target);
  const color = dark ? '#dedede' : '#222222';
  const [tune] = renderAbc(target, source, { staffwidth: 720, foregroundColor: color });
  const svg = target.querySelector('svg');
  if (!svg || !tune || tune.warnings?.length) throw Error('Invalid ABC.');
  svg.style.color = color;
  return svg;
});
