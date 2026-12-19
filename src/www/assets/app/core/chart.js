// Minimal SVG bar chart.

import { h, svg } from './dom.js';

// points: [{ label, value, title }]
export function barChart(points, { height = 180, format = (v) => String(v), color = 'var(--primary)' } = {}) {
  if (!points.length) return h('div', { class: 'empty' }, '暂无数据');
  const width = 640;
  const top = 12;
  const bottom = 24;
  const left = 8;
  const plotH = height - top - bottom;
  const max = Math.max(...points.map((p) => p.value), 0) || 1;
  const slot = (width - left * 2) / points.length;
  const barW = Math.max(2, Math.min(32, slot * 0.7));
  const labelEvery = Math.ceil(points.length / 8);
  const bars = points.map((p, i) => {
    const x = left + slot * i + (slot - barW) / 2;
    const barH = (p.value / max) * plotH;
    return svg(
      'g',
      null,
      svg('rect', { x, y: top + plotH - barH, width: barW, height: Math.max(barH, p.value > 0 ? 1 : 0), rx: 2, fill: color },
        svg('title', null, p.title || `${p.label}: ${format(p.value)}`)),
      i % labelEvery === 0
        ? svg('text', { x: x + barW / 2, y: height - 6, 'text-anchor': 'middle', class: 'chart-label' }, p.label)
        : null,
    );
  });
  return h(
    'div',
    { class: 'chart' },
    svg(
      'svg',
      { viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: 'none', role: 'img' },
      svg('line', { x1: left, x2: width - left, y1: top + plotH, y2: top + plotH, class: 'chart-axis' }),
      bars,
    ),
    h('div', { class: 'chart-max' }, `最大值 ${format(max)}`),
  );
}
