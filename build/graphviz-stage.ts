import { instance } from '@viz-js/viz';
import { stage } from './diagram-stage';

let viz: ReturnType<typeof instance> | undefined;
export const render = stage(async (source, dark) => {
  const engine = await (viz ??= instance());
  const ink = dark ? '#dedede' : '#30363d';
  const common = { color: ink, fontcolor: ink, fontname: 'sans-serif' };
  return engine.renderSVGElement(source, {
    engine: 'dot',
    graphAttributes: { ...common, bgcolor: 'transparent' },
    nodeAttributes: common,
    edgeAttributes: { ...common, arrowsize: 0.7 },
  });
}, true);
