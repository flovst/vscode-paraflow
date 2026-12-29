import { init } from 'echarts';
import { stage } from './diagram-stage';

export const render = stage((source, dark) => {
  const options = JSON.parse(source, (key, value) => {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') throw Error('Invalid chart key.');
    return value;
  });
  const series = Array.isArray(options.series) ? options.series : [options.series];
  if (!series.length || series.some((item: { type?: unknown }) => typeof item?.type !== 'string')) throw Error('Missing chart series.');
  const chart = init(null, dark ? 'dark' : undefined, { renderer: 'svg', ssr: true, width: 720, height: 400 });
  try {
    chart.setOption({ backgroundColor: 'transparent', ...options, animation: false, tooltip: { show: false } });
    // ECharts silently skips unknown series in production builds.
    const rendered = chart.getOption().series;
    if (!Array.isArray(rendered) || rendered.length !== series.length) throw Error('Invalid chart series.');
    const svg = chart.renderToSVGString({ useViewBox: true });
    return new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement as unknown as SVGSVGElement;
  } finally { chart.dispose(); }
});
