import { get } from '../api.js';
import { html, icon, on, fmtBytes, bytesParts, fmtDuration, tz, downloadCsv, showTooltip, hideTooltip, t, button } from '../ui.js';
import { timeSeriesChart, legendHtml, rangeFormat, heatmap, RANGES } from '../charts.js';
import { statTile, deltaHtml, rangeLabel } from './common.js';
import { groupChip } from './client-actions.js';

function savedRange() {
  try { return localStorage.getItem('wgui-range') || '7d'; } catch { return '7d'; }
}

export async function mount({ root, setHeader }) {
  let range = savedRange();
  let view = 'chart';
  let data = null;

  setHeader({
    title: t('Analytics'),
    description: t('Traffic over time, by group and by client.'),
    actions: html`<div class="seg" data-ranges role="tablist" aria-label="${t('Time range')}">${RANGES.map((r) => html`<button type="button" role="tab" data-range="${r.key}">${r.label}</button>`)}</div>`,
  });
  const actions = document.querySelector('[data-actions]');
  const offRange = on(actions, 'click', '[data-range]', (e, b) => {
    range = b.dataset.range;
    try { localStorage.setItem('wgui-range', range); } catch { /* ignore */ }
    load();
  });

  root.innerHTML = String(html`
    <section class="grid cols-4" data-tiles></section>
    <section class="card">
      <div class="card-head"><h2>${t('Traffic over time')}</h2><span class="sub" data-sub></span><span class="spacer"></span>${legendHtml()}
        <div class="seg" data-views><button type="button" data-view="chart">${t('Chart')}</button><button type="button" data-view="table">${t('Table')}</button></div>
        ${button({ label: 'CSV', icon: 'download', variant: 'ghost', size: 'sm', attrs: { 'data-csv': 'series', title: t('Download as CSV') } })}</div>
      <div class="card-body"><div data-chart></div><div data-table hidden></div></div>
    </section>
    <section class="grid cols-2">
      <div class="card"><div class="card-head"><h2>${t('Usage by group')}</h2><span class="sub" data-sub3></span><span class="spacer"></span><a class="small" href="#/groups">${t('Groups')}</a></div><div class="card-body" data-groups></div></div>
      <div class="card"><div class="card-head"><h2>${t('When traffic happens')}</h2><span class="sub">${t('last 28 days')}</span></div><div class="card-body" data-heatmap></div></div>
    </section>
    <section class="card"><div class="card-head"><h2>${t('Usage by client')}</h2><span class="sub" data-sub2></span><span class="spacer"></span>
      ${button({ label: 'CSV', icon: 'download', variant: 'ghost', size: 'sm', attrs: { 'data-csv': 'clients', title: t('Download as CSV') } })}</div><div class="card-body flush" data-clients></div></section>`);

  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-csv]');
    if (!b || !data) return;
    const stamp = new Date().toISOString().slice(0, 10);
    if (b.dataset.csv === 'series') {
      downloadCsv(`traffic-${range}-${stamp}.csv`, [
        [t('Time (ISO)'), t('Download (bytes)'), t('Upload (bytes)'), t('Total (bytes)')],
        ...data.series.map((p) => [new Date(p.t).toISOString(), p.down, p.up, p.down + p.up]),
      ]);
    } else {
      downloadCsv(`usage-by-client-${range}-${stamp}.csv`, [
        [t('Client'), t('Group'), t('Download (bytes)'), t('Upload (bytes)'), t('Total (bytes)')],
        ...data.top.map((r) => [r.name, r.groupName || '', r.down, r.up, r.down + r.up]),
      ]);
    }
  });

  const $ = (s) => root.querySelector(s);
  const chart = timeSeriesChart($('[data-chart]'), { height: 300, ...rangeFormat(range), ariaLabel: t('Traffic over time') });
  on($('[data-views]'), 'click', '[data-view]', (e, b) => { view = b.dataset.view; renderView(); });

  function renderView() {
    for (const b of root.querySelectorAll('[data-view]')) b.classList.toggle('active', b.dataset.view === view);
    $('[data-chart]').hidden = view !== 'chart';
    $('[data-table]').hidden = view !== 'table';
    if (view === 'table' && data) {
      const fmt = rangeFormat(range).titleLabel;
      $('[data-table]').innerHTML = String(html`<div class="table-wrap" style="max-height:360px;overflow:auto"><table class="table">
        <thead><tr><th>${t('Time')}</th><th class="num">${t('Download')}</th><th class="num">${t('Upload')}</th><th class="num">${t('Total')}</th></tr></thead>
        <tbody>${[...data.series].reverse().map((p) => html`<tr><td class="nowrap">${fmt(p.t)}</td><td class="num">${fmtBytes(p.down)}</td><td class="num">${fmtBytes(p.up)}</td><td class="num">${fmtBytes(p.down + p.up)}</td></tr>`)}</tbody>
      </table></div>`);
    }
  }

  function renderTiles() {
    const d = data;
    const total = d.totals.down + d.totals.up;
    const prev = d.previous.down + d.previous.up;
    const [tv, tu] = bytesParts(total);
    const peakTotal = d.peak ? d.peak.down + d.peak.up : 0;
    const [pv, pu] = bytesParts(peakTotal);
    $('[data-tiles]').innerHTML = String(html`
      ${statTile({
        label: t('Total transfer'),
        iconName: 'arrowDown',
        value: tv,
        unit: tu,
        sub: html`${deltaHtml(total, prev)}<span>${range === '1h' ? t('vs previous hour') : range === '24h' ? t('vs previous 24 hours') : t('vs previous {n} days', { n: range.replace('d', '') })}</span>`,
      })}
      ${statTile({
        label: t('Download / upload'),
        iconName: 'zap',
        value: total ? `${Math.round((d.totals.down / total) * 100)}%` : t('None'),
        unit: total ? t('download') : '',
        sub: html`<span class="key"><span class="swatch sw-down"></span>${fmtBytes(d.totals.down)}</span><span class="key"><span class="swatch sw-up"></span>${fmtBytes(d.totals.up)}</span>`,
      })}
      ${statTile({
        label: t('Active clients'),
        iconName: 'clients',
        value: d.activeClients,
        sub: html`<span>${d.sessions === 1 ? t('{n} connection', { n: d.sessions }) : t('{n} connections', { n: d.sessions })}</span><span>${t('{time} online', { time: fmtDuration(d.onlineMs) })}</span>`,
      })}
      ${statTile({
        label: t('Busiest period'),
        iconName: 'clock',
        value: peakTotal ? pv : t('None'),
        unit: peakTotal ? pu : '',
        sub: peakTotal ? html`<span>${rangeFormat(range).titleLabel(d.peak.t)}</span>` : html`<span>${t('No traffic yet')}</span>`,
      })}`);
  }

  function renderGroups() {
    const rows = data.groups || [];
    const total = rows.reduce((a, g) => a + g.down + g.up, 0) || 1;
    const max = Math.max(1, ...rows.map((g) => g.down + g.up));
    $('[data-sub3]').textContent = rangeLabel[range];
    const box = $('[data-groups]');
    if (!rows.length) {
      box.innerHTML = String(html`<div class="empty">${icon('dashboard')}<div>${t('No traffic in the {range}.', { range: rangeLabel[range] })}</div></div>`);
      return;
    }
    box.innerHTML = String(html`<div class="bars">${rows.map((g, i) => {
      const sum = g.down + g.up;
      return html`<div class="bar-row" data-gi="${i}">
        <div class="bar-head">${g.id ? groupChip(g.name, g.color) : html`<span class="group-chip"><span class="gdot" style="background:var(--axis)"></span>${t('No group')}</span>`}
          <span class="muted small">${g.clients === 1 ? t('{n} client', { n: g.clients }) : t('{n} clients', { n: g.clients })}</span>
          <span class="val">${fmtBytes(sum)}</span><span class="pct">${((sum / total) * 100).toFixed(sum / total < 0.1 ? 1 : 0)}%</span></div>
        <div class="bar-track" style="width:${((sum / max) * 100).toFixed(2)}%">
          ${g.down ? html`<div class="bar-seg down" style="flex:${g.down}"></div>` : ''}${g.up ? html`<div class="bar-seg up" style="flex:${g.up}"></div>` : ''}</div>
      </div>`;
    })}</div>`);
    box.onpointermove = (e) => {
      const row = e.target.closest('[data-gi]');
      if (!row) return hideTooltip();
      const g = rows[Number(row.dataset.gi)];
      showTooltip(html`<div class="tt-title">${g.name}</div>
        <div class="tt-row"><span class="swatch sw-down"></span>${t('Download')}<span class="v">${fmtBytes(g.down)}</span></div>
        <div class="tt-row"><span class="swatch sw-up"></span>${t('Upload')}<span class="v">${fmtBytes(g.up)}</span></div>
        <div class="tt-row total">${t('Active clients')}<span class="v">${g.clients}</span></div>`, e.clientX, e.clientY);
    };
    box.onpointerleave = hideTooltip;
  }

  function renderClients() {
    const rows = data.top;
    const total = rows.reduce((a, r) => a + r.down + r.up, 0) || 1;
    const max = Math.max(1, ...rows.map((r) => r.down + r.up));
    $('[data-sub2]').textContent = rangeLabel[range];
    $('[data-clients]').innerHTML = String(rows.length
      ? html`<div class="table-wrap"><table class="table">
          <thead><tr><th>${t('Client')}</th><th class="hide-sm">${t('Group')}</th><th style="width:30%" class="hide-sm">${t('Share')}</th><th class="num hide-xs">${t('Download')}</th><th class="num hide-xs">${t('Upload')}</th><th class="num">${t('Total')}</th></tr></thead>
          <tbody>${rows.map((r) => {
            const sum = r.down + r.up;
            return html`<tr>
              <td class="ellipsis" style="max-width:220px">${r.deleted ? html`<span class="muted">${r.name}</span>` : html`<a href="#/clients/${r.id}">${r.name}</a>`}</td>
              <td class="hide-sm">${r.groupName ? groupChip(r.groupName, r.groupColor, { small: true }) : html`<span class="muted small">${t('No group')}</span>`}</td>
              <td class="hide-sm"><div class="row" style="gap:10px"><div class="bar-track grow" style="height:8px"><div style="display:flex;gap:2px;width:${((sum / max) * 100).toFixed(1)}%;height:100%">
                ${r.down ? html`<div class="bar-seg down" style="flex:${r.down}"></div>` : ''}${r.up ? html`<div class="bar-seg up" style="flex:${r.up}"></div>` : ''}</div></div>
                <span class="muted small num" style="width:44px;text-align:right">${((sum / total) * 100).toFixed(1)}%</span></div></td>
              <td class="num nowrap hide-xs">${fmtBytes(r.down)}</td>
              <td class="num nowrap hide-xs">${fmtBytes(r.up)}</td>
              <td class="num nowrap"><strong>${fmtBytes(sum)}</strong></td>
            </tr>`;
          })}</tbody></table></div>`
      : html`<div class="empty">${icon('analytics')}<div>${t('No traffic in the {range}.', { range: rangeLabel[range] })}</div></div>`);
  }

  async function load() {
    for (const b of actions.querySelectorAll('[data-range]')) b.classList.toggle('active', b.dataset.range === range);
    const [a, hm] = await Promise.all([
      get(`/api/analytics?range=${range}&tz=${tz()}`),
      get(`/api/analytics/heatmap?days=28&tz=${tz()}`),
    ]);
    data = a;
    $('[data-sub]').textContent = rangeLabel[range];
    chart.setOptions(rangeFormat(range));
    chart.update(a.series);
    renderTiles();
    renderGroups();
    renderClients();
    renderView();
    heatmap($('[data-heatmap]'), hm.cells, { days: hm.days });
  }

  await load();
  const timer = setInterval(() => { if (!document.hidden) load().catch(() => {}); }, 60000);
  return () => {
    clearInterval(timer);
    offRange();
    chart.destroy();
  };
}
