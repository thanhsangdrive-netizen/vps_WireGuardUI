import { get } from '../api.js';
import { html, icon, button, fmtBytes, bytesParts, fmtRate, fmtAxisBytes, fmtDuration, copyable, tz, t, locale } from '../ui.js';
import { timeSeriesChart, barList, sparkline, legendHtml, rangeFormat } from '../charts.js';
import { eventList, statTile, avatar } from './common.js';
import { openClientForm, openConnect, groupsData } from './client-actions.js';
import { openOnboarding } from './onboarding.js';

const ONBOARD_KEY = 'wgui-onboard-dismissed';

export async function mount({ root, setHeader, app }) {
  setHeader({
    title: t('Dashboard'),
    description: t('Your VPN at a glance: who is connected and how much traffic flows.'),
    actions: button({ label: t('New client'), icon: 'plus', variant: 'primary', compact: true, attrs: { 'data-new-client': true } }),
  });
  document.querySelector('[data-new-client]').addEventListener('click', () => openClientForm(null, { onSaved: refreshSlow }));

  root.innerHTML = String(html`
    <section data-onboard></section>
    <section class="grid cols-4" data-tiles></section>
    <section class="grid main-side">
      <div class="card">
        <div class="card-head"><h2>${t('Live throughput')}</h2><span class="live-badge">${t('Live')}</span><span class="sub">${t('last 10 minutes')}</span><span class="spacer"></span>${legendHtml()}</div>
        <div class="card-body"><div data-live-chart></div></div>
      </div>
      <div class="card" data-server></div>
    </section>
    <section class="grid main-side">
      <div class="card">
        <div class="card-head"><h2>${t('Traffic')}</h2><span class="sub">${t('last 24 hours')}</span><span class="spacer"></span>${legendHtml()}</div>
        <div class="card-body"><div data-day-chart></div></div>
      </div>
      <div class="card">
        <div class="card-head"><h2>${t('Top clients')}</h2><span class="sub">${t('last 24 hours')}</span><span class="spacer"></span><a class="small" href="#/analytics">${t('Analytics')}</a></div>
        <div class="card-body" data-top></div>
      </div>
    </section>
    <section class="grid cols-2">
      <div class="card">
        <div class="card-head"><h2>${t('Connected now')}</h2><span class="spacer"></span><a class="small" href="#/clients">${t('All clients')}</a></div>
        <div class="card-body flush" data-online></div>
      </div>
      <div class="card">
        <div class="card-head"><h2>${t('Recent activity')}</h2><span class="spacer"></span><a class="small" href="#/monitor?tab=log">${t('View all')}</a></div>
        <div class="card-body flush" data-events></div>
      </div>
    </section>`);

  const $ = (s) => root.querySelector(s);
  const liveChart = timeSeriesChart($('[data-live-chart]'), {
    height: 220,
    format: fmtRate,
    axisFormat: (v) => (v ? `${fmtAxisBytes(v)}/s` : '0'),
    tickLabel: (ts) => new Date(ts).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }),
    titleLabel: (ts) => new Date(ts).toLocaleTimeString(locale),
    emptyText: t('No traffic right now'),
    ariaLabel: t('Live download and upload throughput'),
  });
  const dayChart = timeSeriesChart($('[data-day-chart]'), { height: 240, ...rangeFormat('24h'), ariaLabel: t('Traffic over the last 24 hours') });

  let summary = null;
  let clients = [];
  let live = null;
  let groupCount = 0;

  function renderOnboarding() {
    let dismissed = false;
    try { dismissed = localStorage.getItem(ONBOARD_KEY) === '1'; } catch { /* ignore */ }
    const s = app.status;
    if (!s || dismissed) { $('[data-onboard]').innerHTML = ''; return; }
    const steps = [
      { done: s.interfaces.every((i) => i.host), title: t('Set the public address'), text: t('So client configs know where to connect.'), action: button({ label: t('Set address'), size: 'sm', href: `#/networks/${(s.interfaces.find((i) => !i.host) || s.interfaces[0]).id}?tab=settings` }) },
      { done: clients.length > 0, title: t('Create your first client'), text: t('One per phone, laptop, server or router.'), action: button({ label: t('New client'), icon: 'plus', variant: 'primary', size: 'sm', attrs: { 'data-ob': 'new' } }) },
      { done: clients.some((c) => c.lastHandshake), title: t('Connect a device'), text: t('Scan the QR code with the WireGuard app.'), action: clients.length ? button({ label: t('Show QR code'), icon: 'qr', size: 'sm', attrs: { 'data-ob': 'connect' } }) : '' },
      { done: groupCount > 0, title: t('Organise into groups'), text: t('People, machines, sites: whatever fits you.'), action: button({ label: t('Set up groups'), size: 'sm', href: '#/groups' }) },
      { done: !app.initialPassword, title: t('Change the admin password'), text: t('Replace the generated one.'), action: button({ label: t('Change password'), size: 'sm', href: '#/settings?section=account' }) },
    ];
    const done = steps.filter((x) => x.done).length;
    if (done === steps.length) { $('[data-onboard]').innerHTML = ''; return; }
    $('[data-onboard]').innerHTML = String(html`<div class="card onboard">
      <div><h2>${t('Get started')}</h2><div class="muted small">${t('{done} of {total} done. Finish setting up your VPN.', { done, total: steps.length })}</div></div>
      <div class="row">${button({ label: t('Open the setup guide'), icon: 'zap', variant: 'primary', size: 'sm', attrs: { 'data-ob': 'guide' } })}<div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="${steps.length}" aria-valuenow="${done}" aria-label="${t('Setup progress')}"><span style="width:${(done / steps.length) * 100}%"></span></div>
        ${button({ label: t('Hide setup checklist'), icon: 'x', variant: 'ghost', size: 'sm', iconOnly: true, attrs: { 'data-ob': 'dismiss', title: t('Hide') } })}</div>
      <ol class="onboard-steps">${steps.map((x) => html`<li class="onboard-step ${x.done ? 'done' : ''}">
        <span class="tick">${x.done ? icon('check') : ''}</span>
        <div><strong>${x.title}</strong><span class="muted small">${x.done ? t('Done') : x.text}</span>${x.done ? '' : x.action}</div></li>`)}</ol>
    </div>`);
  }

  $('[data-onboard]').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ob]');
    if (!b) return;
    if (b.dataset.ob === 'guide') openOnboarding(app);
    if (b.dataset.ob === 'new') openClientForm(null, { onSaved: refreshSlow });
    if (b.dataset.ob === 'connect') openConnect(clients[0]);
    if (b.dataset.ob === 'dismiss') {
      try { localStorage.setItem(ONBOARD_KEY, '1'); } catch { /* ignore */ }
      renderOnboarding();
    }
  });

  function renderTiles() {
    if (!summary) return;
    const g = live?.global || [];
    const now = g[g.length - 1] || { down: 0, up: 0 };
    const today = summary.today.down + summary.today.up;
    const month = summary.month.down + summary.month.up;
    const [tv, tu] = bytesParts(today);
    const [mv, mu] = bytesParts(month);
    const rate = fmtRate(now.down + now.up).split(' ');
    const online = live ? live.clients.filter((c) => c.online).length : summary.clients.online;
    $('[data-tiles]').innerHTML = String(html`
      ${statTile({
        label: t('Online now'),
        iconName: 'plug',
        value: online,
        unit: `/ ${summary.clients.enabled}`,
        sub: html`<span>${t('{n} clients', { n: summary.clients.total })}</span>${summary.clients.total - summary.clients.enabled ? html`<span>${t('{n} disabled', { n: summary.clients.total - summary.clients.enabled })}</span>` : ''}`,
      })}
      ${statTile({
        label: t('Throughput'),
        iconName: 'zap',
        value: rate[0],
        unit: rate[1],
        sub: html`<span class="key"><span class="swatch sw-down"></span>${fmtRate(now.down)}</span><span class="key"><span class="swatch sw-up"></span>${fmtRate(now.up)}</span>`,
        trend: sparkline(g.slice(-60).map((p) => p.down + p.up), { color: 'var(--down)', height: 32 }),
      })}
      ${statTile({
        label: t('Traffic today'),
        iconName: 'arrowDown',
        value: tv,
        unit: tu,
        sub: html`<span class="key"><span class="swatch sw-down"></span>${fmtBytes(summary.today.down)}</span><span class="key"><span class="swatch sw-up"></span>${fmtBytes(summary.today.up)}</span>`,
      })}
      ${statTile({
        label: t('This month'),
        iconName: 'calendar',
        value: mv,
        unit: mu,
        sub: html`<span>${t('All time {total}', { total: fmtBytes(summary.allTime.down + summary.allTime.up) })}</span>`,
      })}`);
  }

  function renderOnline() {
    const byId = new Map((live?.clients || []).map((c) => [c.id, c]));
    const rows = clients
      .map((c) => ({ ...c, ...(byId.get(c.id) || {}) }))
      .filter((c) => c.online)
      .sort((a, b) => b.downRate + b.upRate - (a.downRate + a.upRate))
      .slice(0, 8);
    $('[data-online]').innerHTML = String(rows.length
      ? html`<div class="list">${rows.map((c) => html`<a class="list-item" href="#/clients/${c.id}" style="color:inherit;text-decoration:none">
          ${avatar(c)}
          <div class="grow"><div class="ellipsis" style="font-weight:600">${c.name}</div>
            <div class="meta ellipsis">${c.address.split('/')[0]}${c.endpoint ? html` · ${t('from {ip}', { ip: c.endpoint.replace(/:\d+$/, '') })}` : ''}</div></div>
          <div class="rates"><span class="r"><span class="swatch sw-down"></span>${fmtRate(c.downRate)}</span><span class="r"><span class="swatch sw-up"></span>${fmtRate(c.upRate)}</span></div>
        </a>`)}</div>`
      : html`<div class="empty">${icon('plug')}<h3>${t('No one is connected')}</h3><div>${t('Clients appear here as soon as their tunnel is up.')}</div></div>`);
  }

  function renderServer() {
    const s = app.status;
    if (!s) return;
    const sys = s.system;
    const memUsed = sys.memTotal - sys.memFree;
    const ifRow = (i) => html`<a class="iface-row" href="#/networks/${i.id}">
        <span class="dot ${i.up ? 'online' : 'critical'}"></span>
        <span class="grow"><strong>${i.name}</strong> <span class="muted small">${i.address}${i.address6 ? ` · ${i.address6}` : ''}</span>
          <span class="muted small ellipsis" style="display:block">${i.host ? `${i.host}:${i.port}` : t('port {port} · endpoint not set', { port: i.port })}</span></span>
        <span class="small num nowrap">${i.online}/${i.clients} <span class="muted">${t('online')}</span></span>
      </a>`;
    $('[data-server]').innerHTML = String(html`
      <div class="card-head"><h2>${t('Server')}</h2><span class="spacer"></span><a class="small" href="#/networks">${t('All networks')}</a></div>
      <div class="card-body stack" style="gap:14px">
        <div class="iface-list">${s.interfaces.map(ifRow)}</div>
        <dl class="kv">
          ${s.interfaces.length === 1 ? html`<dt>${t('Public key')}</dt><dd>${copyable(s.interfaces[0].publicKey)}</dd>` : ''}
          <dt>${t('Host')}</dt><dd class="ellipsis">${sys.hostname}</dd>
          <dt>${t('Load')}</dt><dd>${sys.load.map((l) => l.toFixed(2)).join(' · ')} <span class="muted">(${sys.cpus} CPU)</span></dd>
          <dt>${t('Memory')}</dt><dd>${fmtBytes(memUsed)} <span class="muted">${t('of {total}', { total: fmtBytes(sys.memTotal) })}</span></dd>
          <dt>${t('Uptime')}</dt><dd>${fmtDuration(sys.uptime * 1000)}</dd>
        </dl>
      </div>`);
  }

  async function refreshLive() {
    try {
      live = await get('/api/live');
      // A line needs a few samples before it means anything
      if (live.global.length >= 3) liveChart.update(live.global);
      else $('[data-live-chart]').innerHTML = String(html`<div class="chart-empty" style="height:220px">${icon('clock')}&nbsp;${t('Collecting live data. The chart fills in over the next few seconds…')}</div>`);
      renderTiles();
      renderOnline();
    } catch { /* transient */ }
  }

  async function refreshSlow() {
    const [sum, cl, an, ev] = await Promise.all([
      get(`/api/summary?tz=${tz()}`),
      get('/api/clients'),
      get(`/api/analytics?range=24h&tz=${tz()}`),
      get('/api/events?limit=8'),
    ]);
    summary = sum;
    clients = cl;
    groupCount = (await groupsData(true).catch(() => ({ groups: [] }))).groups.length;
    renderOnboarding();
    dayChart.update(an.series);
    barList($('[data-top]'), an.top.map((r) => ({ ...r, href: r.deleted ? null : `#/clients/${r.id}` })), { limit: 6, emptyText: t('No traffic in the last 24 hours') });
    $('[data-events]').innerHTML = String(eventList(ev));
    renderTiles();
    renderOnline();
    renderServer();
  }

  await refreshSlow();
  await refreshLive();
  const liveMs = Math.max(2000, live?.pollMs || 5000);
  const t1 = setInterval(() => { if (!document.hidden) refreshLive(); }, liveMs);
  const t2 = setInterval(() => { if (!document.hidden) refreshSlow().catch(() => {}); }, 30000);
  const onStatus = () => { renderServer(); renderOnboarding(); };
  app.statusListeners.add(onStatus);
  const onChanged = () => refreshSlow().catch(() => {});
  window.addEventListener('app:changed', onChanged);

  return () => {
    clearInterval(t1);
    clearInterval(t2);
    app.statusListeners.delete(onStatus);
    window.removeEventListener('app:changed', onChanged);
    liveChart.destroy();
    dayChart.destroy();
  };
}

