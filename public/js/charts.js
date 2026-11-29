// Small dependency-free SVG/HTML charts: time series, sparkline, bar list, heatmap, meter.

import { html, raw, esc, fmtBytes, fmtAxisBytes, showTooltip, hideTooltip, icon, t, locale } from './ui.js';

export const SERIES = [
  { key: 'down', label: t('Download'), color: 'var(--down)', sw: 'sw-down' },
  { key: 'up', label: t('Upload'), color: 'var(--up)', sw: 'sw-up' },
];

/** Clean axis ticks. Byte values step in binary units (… 512 MB, 1 GB, 1.5 GB …). */
export function niceTicks(max, count = 4, base = 1024) {
  if (!(max > 0)) return { ticks: [0], top: 1 };
  let unit = 1;
  while (max / unit >= base) unit *= base;
  const scaled = max / unit;
  const raw0 = scaled / count;
  const mag = 10 ** Math.floor(Math.log10(raw0));
  const step = [1, 2, 2.5, 5, 10].map((s) => s * mag).find((s) => s >= raw0) * unit;
  const top = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = 0; v <= top + step / 2; v += step) ticks.push(v);
  return { ticks, top };
}

export function legendHtml(series = SERIES) {
  return html`<div class="legend">${series.map((s) => html`<span class="key"><span class="swatch line ${s.sw}"></span>${s.label}</span>`)}</div>`;
}

/**
 * Line + area time series with a crosshair tooltip.
 * opts: { height, series, format, axisFormat, tickLabel(t), isTick(t,i,n), titleLabel(t), endLabels, emptyText }
 */
export function timeSeriesChart(container, opts = {}) {
  const o = {
    height: 240,
    series: SERIES,
    format: (v) => fmtBytes(v),
    axisFormat: fmtAxisBytes,
    tickLabel: (t) => new Date(t).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }),
    titleLabel: (t) => new Date(t).toLocaleString(locale),
    isTick: null,
    endLabels: true,
    emptyText: t('No traffic in this period'),
    ...opts,
  };
  let points = [];
  let geom = null;
  container.classList.add('chart');

  function render() {
    const W = Math.max(240, container.clientWidth || 600);
    const H = o.height;
    const n = points.length;
    const keys = o.series.map((s) => s.key);
    const max = n ? Math.max(0, ...points.flatMap((p) => keys.map((k) => p[k] || 0))) : 0;
    const { ticks, top } = niceTicks(max, 4);
    const labelW = Math.max(...ticks.map((t) => o.axisFormat(t).length)) * 6.4 + 12;
    const wantEnd = o.endLabels && W >= 560 && n > 1 && max > 0;
    const m = { top: 10, right: wantEnd ? 74 : 6, bottom: 26, left: labelW };
    const iw = W - m.left - m.right;
    const ih = H - m.top - m.bottom;
    const x = (i) => m.left + (n <= 1 ? iw / 2 : (i / (n - 1)) * iw);
    const y = (v) => m.top + ih - (v / top) * ih;
    geom = { m, iw, ih, x, y, n };

    const grid = ticks.map((t) => {
      const yy = Math.round(y(t)) + 0.5;
      return `<line class="${t === 0 ? 'base-line' : 'grid-line'}" x1="${m.left}" x2="${W - m.right}" y1="${yy}" y2="${yy}"/>` +
        `<text class="axis-label" x="${m.left - 8}" y="${yy + 4}" text-anchor="end">${esc(o.axisFormat(t))}</text>`;
    }).join('');

    let xTicks = '';
    if (n > 1) {
      const step = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 90))));
      points.forEach((p, i) => {
        const isTick = o.isTick ? o.isTick(p.t, i, n) : (n - 1 - i) % step === 0;
        if (!isTick) return;
        const xx = x(i);
        const anchor = xx < m.left + 24 ? 'start' : xx > W - m.right - 24 ? 'end' : 'middle';
        xTicks += `<text class="axis-label" x="${xx}" y="${H - 6}" text-anchor="${anchor}">${esc(o.tickLabel(p.t))}</text>`;
      });
    }

    let areas = '';
    let lines = '';
    let ends = '';
    if (n > 0 && max > 0) {
      const endYs = [];
      for (const s of o.series) {
        const pts = points.map((p, i) => `${x(i).toFixed(1)},${y(p[s.key] || 0).toFixed(1)}`);
        lines += `<path class="series-line" stroke="${s.color}" d="M${pts.join('L')}"/>`;
        areas += `<path fill="${s.color}" fill-opacity="0.1" d="M${pts.join('L')}L${x(n - 1).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z"/>`;
        endYs.push(y(points[n - 1][s.key] || 0));
      }
      // Direct end labels only when they don't collide; otherwise legend + tooltip carry identity
      const sorted = [...endYs].sort((a, b) => a - b);
      const clear = sorted.every((v, i) => i === 0 || v - sorted[i - 1] >= 14);
      if (wantEnd && clear) {
        o.series.forEach((s, i) => {
          ends += `<text class="end-label" x="${x(n - 1) + 8}" y="${endYs[i] + 4}">${esc(s.label)}</text>`;
        });
      }
    }

    container.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="${esc(o.ariaLabel || t('Traffic chart'))}">
        ${grid}${xTicks}${areas}${lines}${ends}
        <g class="hover" visibility="hidden">
          <line class="crosshair" y1="${m.top}" y2="${m.top + ih}"/>
          ${o.series.map((s) => `<circle class="hover-dot" r="4.5" fill="${s.color}" data-k="${s.key}"/>`).join('')}
        </g>
        <rect class="hit" x="${m.left}" y="${m.top}" width="${Math.max(0, iw)}" height="${ih}" fill="transparent"/>
      </svg>
      ${n && max === 0 ? `<div class="chart-empty" style="position:absolute;inset:0 0 26px ${m.left}px">${esc(o.emptyText)}</div>` : ''}`;
  }

  function onMove(e) {
    if (!geom || !points.length) return;
    const svg = container.querySelector('svg');
    const rect = svg.getBoundingClientRect();
    const scale = rect.width / (svg.viewBox.baseVal.width || rect.width);
    const px = (e.clientX - rect.left) / scale;
    const { m, iw, x, y, n } = geom;
    const i = n <= 1 ? 0 : Math.max(0, Math.min(n - 1, Math.round(((px - m.left) / iw) * (n - 1))));
    const p = points[i];
    const g = svg.querySelector('.hover');
    g.setAttribute('visibility', 'visible');
    const line = g.querySelector('line');
    line.setAttribute('x1', x(i));
    line.setAttribute('x2', x(i));
    for (const c of g.querySelectorAll('circle')) {
      c.setAttribute('cx', x(i));
      c.setAttribute('cy', y(p[c.dataset.k] || 0));
    }
    const total = o.series.reduce((a, s) => a + (p[s.key] || 0), 0);
    showTooltip(html`
      <div class="tt-title">${o.titleLabel(p.t)}</div>
      ${o.series.map((s) => html`<div class="tt-row"><span class="swatch ${s.sw}"></span>${s.label}<span class="v">${o.format(p[s.key] || 0)}</span></div>`)}
      ${o.series.length > 1 ? html`<div class="tt-row total">${t('Total')}<span class="v">${o.format(total)}</span></div>` : ''}`, e.clientX, e.clientY);
  }

  function onLeave() {
    container.querySelector('.hover')?.setAttribute('visibility', 'hidden');
    hideTooltip();
  }

  container.addEventListener('pointermove', onMove);
  container.addEventListener('pointerleave', onLeave);
  const ro = new ResizeObserver(() => { if (points.length) render(); });
  ro.observe(container);

  return {
    update(next) {
      points = next || [];
      render();
    },
    /** Change formatters/options (e.g. when the time range changes). */
    setOptions(next) {
      Object.assign(o, next);
    },
    destroy() {
      ro.disconnect();
      container.removeEventListener('pointermove', onMove);
      container.removeEventListener('pointerleave', onLeave);
      hideTooltip();
    },
  };
}

/** Tiny trend line. values: number[] */
export function sparkline(values, { color = 'var(--down)', height = 26 } = {}) {
  const n = values.length;
  if (n < 2) return raw(`<svg class="spark" viewBox="0 0 100 ${height}" preserveAspectRatio="none"><line x1="0" x2="100" y1="${height - 1}" y2="${height - 1}" stroke="var(--grid)" stroke-width="1" vector-effect="non-scaling-stroke"/></svg>`);
  const max = Math.max(...values, 1);
  const pts = values.map((v, i) => `${((i / (n - 1)) * 100).toFixed(2)},${(height - 1 - (v / max) * (height - 3)).toFixed(2)}`);
  return raw(`<svg class="spark" viewBox="0 0 100 ${height}" preserveAspectRatio="none" aria-hidden="true">
    <path d="M${pts.join('L')}L100,${height}L0,${height}Z" fill="${color}" fill-opacity="0.1"/>
    <path d="M${pts.join('L')}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
  </svg>`);
}

/** Horizontal stacked bars (download | upload) sorted by total. rows: [{id, name, down, up, href}] */
export function barList(container, rows, { limit = 8, emptyText = t('No traffic yet') } = {}) {
  const list = rows.slice(0, limit);
  const max = Math.max(1, ...list.map((r) => r.down + r.up));
  const total = rows.reduce((a, r) => a + r.down + r.up, 0) || 1;
  if (!list.length) {
    container.innerHTML = String(html`<div class="empty">${icon('analytics')}<div>${emptyText}</div></div>`);
    return;
  }
  container.innerHTML = String(html`<div class="bars">${list.map((r, i) => {
    const t = r.down + r.up;
    const w = (t / max) * 100;
    const tag = r.href ? 'a' : 'div';
    return html`${raw(`<${tag} class="bar-row" data-i="${i}"${r.href ? ` href="${esc(r.href)}"` : ''}>`)}
      <div class="bar-head"><span class="name">${r.name}</span><span class="val">${fmtBytes(t)}</span><span class="pct">${((t / total) * 100).toFixed(t / total < 0.1 ? 1 : 0)}%</span></div>
      <div class="bar-track" style="width:${w.toFixed(2)}%">
        ${r.down ? raw(`<div class="bar-seg down" style="flex:${r.down}"></div>`) : ''}
        ${r.up ? raw(`<div class="bar-seg up" style="flex:${r.up}"></div>`) : ''}
      </div>
    ${raw(`</${tag}>`)}`;
  })}</div>`);
  container.onpointermove = (e) => {
    const row = e.target.closest('.bar-row');
    if (!row) return hideTooltip();
    const r = list[Number(row.dataset.i)];
    showTooltip(html`<div class="tt-title">${r.name}</div>
      <div class="tt-row"><span class="swatch sw-down"></span>${t('Download')}<span class="v">${fmtBytes(r.down)}</span></div>
      <div class="tt-row"><span class="swatch sw-up"></span>${t('Upload')}<span class="v">${fmtBytes(r.up)}</span></div>
      <div class="tt-row total">${t('Share of traffic')}<span class="v">${(((r.down + r.up) / total) * 100).toFixed(1)}%</span></div>`, e.clientX, e.clientY);
  };
  container.onpointerleave = hideTooltip;
}

const DAYS = [t('Sun'), t('Mon'), t('Tue'), t('Wed'), t('Thu'), t('Fri'), t('Sat')];

/** Weekday x hour heatmap. cells: [{dow, hour, bytes}] (dow 0 = Sunday). Weeks start on Monday. */
export function heatmap(container, cells, { days = 28 } = {}) {
  const grid = Array.from({ length: 7 }, () => new Array(24).fill(0));
  for (const c of cells) grid[c.dow][c.hour] = c.bytes;
  const max = Math.max(1, ...grid.flat());
  const order = [1, 2, 3, 4, 5, 6, 0];
  const weeks = days / 7;
  let out = `<div class="heatmap" role="img" aria-label="${esc(t('Traffic by weekday and hour'))}">`;
  for (const d of order) {
    out += `<div class="hm-day">${DAYS[d]}</div>`;
    for (let h = 0; h < 24; h++) {
      const v = grid[d][h];
      // sqrt scale so quieter hours stay distinguishable
      const pct = v ? Math.max(6, Math.round(Math.sqrt(v / max) * 100)) : 0;
      const bg = v ? `color-mix(in oklab, var(--seq-hi) ${pct}%, var(--seq-lo))` : 'var(--surface-2)';
      out += `<div class="hm-cell" data-d="${d}" data-h="${h}" style="background:${bg}"></div>`;
    }
  }
  out += '<div></div>';
  for (let h = 0; h < 24; h++) out += `<div class="hm-hour">${h % 6 === 0 ? `${String(h).padStart(2, '0')}h` : ''}</div>`;
  out += `</div><div class="hm-legend">${esc(t('Less'))}<span class="ramp"></span>${esc(t('More'))}</div>`;
  container.innerHTML = out;
  container.onpointermove = (e) => {
    const cell = e.target.closest('.hm-cell');
    if (!cell) return hideTooltip();
    const d = Number(cell.dataset.d);
    const h = Number(cell.dataset.h);
    showTooltip(html`<div class="tt-title">${DAYS[d]} ${String(h).padStart(2, '0')}:00–${String((h + 1) % 24).padStart(2, '0')}:00</div>
      <div class="tt-row">${t('Avg per week')}<span class="v">${fmtBytes(grid[d][h] / weeks)}</span></div>
      <div class="tt-row">${t('Total ({days} days)', { days })}<span class="v">${fmtBytes(grid[d][h])}</span></div>`, e.clientX, e.clientY);
  };
  container.onpointerleave = hideTooltip;
}

/** Data-limit meter. */
export function meter(used, limit, { label = true } = {}) {
  const pct = limit ? Math.min(100, (used / limit) * 100) : 0;
  const level = pct >= 90 ? 'critical' : pct >= 75 ? 'warning' : '';
  return html`<div class="meter ${level}" title="${t('{used} of {limit} used', { used: fmtBytes(used), limit: fmtBytes(limit) })}">
    <div class="meter-track"><div class="meter-fill" style="width:${pct.toFixed(1)}%"></div></div>
    ${label ? html`<div class="meter-label"><span>${level ? icon('alert', 'meter-icon') : ''}${fmtBytes(used)} / ${fmtBytes(limit)}</span><span>${pct.toFixed(0)}%</span></div>` : ''}
  </div>`;
}

/** Range presets shared by charts. */
export const RANGES = [
  { key: '1h', label: '1H' },
  { key: '24h', label: '24H' },
  { key: '7d', label: '7D' },
  { key: '30d', label: '30D' },
  { key: '90d', label: '90D' },
];

/** Axis/tooltip formatting per range. */
export function rangeFormat(range) {
  const time = (t) => new Date(t).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const day = (t) => new Date(t).toLocaleDateString(locale, { month: 'short', day: 'numeric' });
  const weekday = (t) => `${new Date(t).toLocaleDateString(locale, { weekday: 'short' })} ${new Date(t).getDate()}`;
  switch (range) {
    case '1h':
      return { tickLabel: time, titleLabel: time, isTick: (t) => new Date(t).getMinutes() % 10 === 0 };
    case '24h':
      return {
        tickLabel: time,
        titleLabel: (t) => `${time(t)} – ${time(t + 15 * 60000)}`,
        isTick: (t) => { const d = new Date(t); return d.getMinutes() === 0 && d.getHours() % 4 === 0; },
      };
    case '7d':
      return {
        tickLabel: weekday,
        titleLabel: (t) => `${weekday(t)}, ${time(t)}`,
        isTick: (t) => new Date(t).getHours() === 0,
      };
    default:
      return { tickLabel: day, titleLabel: (t) => new Date(t).toLocaleDateString(locale, { weekday: 'short', month: 'short', day: 'numeric' }), isTick: null };
  }
}
