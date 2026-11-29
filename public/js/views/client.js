import { get } from '../api.js';
import {
  html, icon, button, on, fmtBytes, fmtRate, fmtDate, fmtDateTime, fmtDuration, timeAgo, timeUntil, copyable, showMenu, tz, t, th,
} from '../ui.js';
import { timeSeriesChart, sparkline, meter, legendHtml, rangeFormat, heatmap } from '../charts.js';
import { sessionTable, eventList, avatar, rangeLabel } from './common.js';
import {
  openClientForm, openConnect, clientMenuItems, statusHtml, clientBadges, clientStatus, interfaces, groupChip,
} from './client-actions.js';

const RANGES = ['24h', '7d', '30d', '90d'];

/** An internet exit: whether it works, who goes through it and what happens when it is offline. */
function exitSummary(c) {
  const state = !c.enabled ? t('Off: this client is disabled')
    : c.exit.online ? t('Working')
      : c.lastHandshake ? t('Offline') : t('Not set up yet: run the Linux command from Connect on that server');
  const who = c.exit.for === 'all' ? t('every device on this network') : t('chosen groups and devices');
  // One block, so the lines stack and wrap (the detail list keeps its direct small notes on one line)
  return html`<div><div>${state}</div>
    <div class="muted small">${t('{n} devices go out through it', { n: c.exit.users })} (${who})</div>
    <div class="muted small">${c.exit.fallback ? t('If it goes offline: its devices go out directly from this server') : t('If it goes offline: its devices have no internet')}</div></div>`;
}

export async function mount({ root, params, setHeader }) {
  const id = Number(params.id);
  let c = await get(`/api/clients/${id}`);
  const ifs = await interfaces(true);
  const ifaceOf = () => ifs.find((x) => x.id === c.interfaceId) || ifs[0];
  let range = '7d';

  const header = () => setHeader({
    title: c.name,
    crumbs: html`<a href="#/clients">${t('Clients')}</a> / ${c.groupName ? html`<a href="#/clients?group=${c.groupId}">${c.groupName}</a> /` : ''}`,
    actions: html`${button({ label: c.keyMode === 'device' ? t('Config template') : t('Connect'), icon: c.keyMode === 'device' ? 'file' : 'qr', variant: 'primary', compact: true, attrs: { 'data-a': 'connect' } })}
      ${button({ label: t('Edit'), icon: 'edit', compact: true, attrs: { 'data-a': 'edit' } })}
      <span>${button({ label: t('More actions'), icon: 'more', iconOnly: true, attrs: { 'data-a': 'more' } })}</span>`,
  });
  header();
  const actions = document.querySelector('[data-actions]');
  const offActions = on(actions, 'click', '[data-a]', (e, b) => {
    const a = b.dataset.a;
    if (a === 'connect') openConnect(c);
    if (a === 'edit') openClientForm(c, { onSaved: refresh });
    if (a === 'more') {
      showMenu(b, clientMenuItems(c, {
        includeEdit: false,
        onChange: refresh,
        onDeleted: () => { location.hash = '#/clients'; },
      }));
    }
  });

  root.innerHTML = String(html`
    <section class="grid cols-4" data-tiles></section>
    <section class="card">
      <div class="card-head"><h2>${t('Usage')}</h2><span class="sub" data-range-sub></span><span class="spacer"></span>
        ${legendHtml()}
        <div class="seg" data-ranges>${RANGES.map((r) => html`<button type="button" data-range="${r}">${r.toUpperCase()}</button>`)}</div></div>
      <div class="card-body"><div class="row wrap small text-2" style="gap:18px;margin-bottom:10px" data-range-stats></div><div data-chart></div></div>
    </section>
    <section class="grid main-side">
      <div class="card"><div class="card-head"><h2>${t('Connections')}</h2><span class="sub">${t('most recent')}</span><span class="spacer"></span>
        ${button({ label: t('Blocking'), icon: 'ban', size: 'sm', variant: 'ghost', compact: true, href: `#/monitor?tab=block&client=${c.id}` })}
        ${button({ label: t('Full history'), icon: 'eye', size: 'sm', variant: 'ghost', compact: true, href: `#/monitor?tab=timeline&client=${c.id}&range=30d` })}</div>
        <div class="card-body flush" data-sessions></div></div>
      <div class="card"><div class="card-head"><h2>${t('Details')}</h2></div><div class="card-body" data-details></div></div>
    </section>
    <section class="grid cols-2">
      <div class="card"><div class="card-head"><h2>${t('When it\'s used')}</h2><span class="sub">${t('last 28 days, your local time')}</span></div><div class="card-body" data-heatmap></div></div>
      <div class="card"><div class="card-head"><h2>${t('Activity')}</h2></div><div class="card-body flush" data-events></div></div>
    </section>`);

  const $ = (sel) => root.querySelector(sel);
  const chart = timeSeriesChart($('[data-chart]'), { height: 260, ...rangeFormat(range), ariaLabel: t('Traffic for {name}', { name: c.name }) });
  on($('[data-ranges]'), 'click', '[data-range]', (e, b) => { range = b.dataset.range; loadAnalytics(); });

  function renderTiles() {
    const st = clientStatus(c);
    const hist = c.history || [];
    $('[data-tiles]').innerHTML = String(html`
      <div class="card stat">
        <div class="stat-label">${icon('plug')}${t('Status')}</div>
        <div class="row status-row" style="gap:12px">${avatar(c)}<div><div style="font-size:18px;font-weight:600">${st.label}</div>
          <div class="stat-sub">${c.online ? t('Handshake {ago}', { ago: timeAgo(c.lastHandshake) }) : st.detail || (c.enabled ? t('Not connected yet') : t('No VPN access'))}</div></div></div>
        <div class="row wrap">${clientBadges(c)}</div>
      </div>
      <div class="card stat">
        <div class="stat-label">${icon('zap')}${t('Current speed')}</div>
        <div class="stat-value">${fmtRate(c.downRate + c.upRate).split(' ')[0]}<small>${fmtRate(c.downRate + c.upRate).split(' ')[1]}</small></div>
        <div class="stat-sub"><span class="key"><span class="swatch sw-down"></span>${fmtRate(c.downRate)}</span><span class="key"><span class="swatch sw-up"></span>${fmtRate(c.upRate)}</span></div>
        <div class="stat-trend">${sparkline(hist.map((h) => h[1] + h[2]), { height: 32 })}</div>
      </div>
      <div class="card stat">
        <div class="stat-label">${icon('arrowDown')}${t('Total transfer')}</div>
        <div class="stat-value">${fmtBytes(c.totalDown + c.totalUp).split(' ')[0]}<small>${fmtBytes(c.totalDown + c.totalUp).split(' ')[1]}</small></div>
        <div class="stat-sub"><span class="key"><span class="swatch sw-down"></span>${fmtBytes(c.totalDown)}</span><span class="key"><span class="swatch sw-up"></span>${fmtBytes(c.totalUp)}</span></div>
        <div class="stat-sub">${t('since {date}', { date: fmtDate(c.createdAt) })}</div>
      </div>
      <div class="card stat">
        <div class="stat-label">${icon('gauge')}${t('Limits')}</div>
        ${c.quotaBytes
          ? html`<div style="margin:6px 0 2px">${meter(c.quotaUsed, c.quotaBytes)}</div>
              <div class="stat-sub">${c.quotaPeriod === 'monthly' ? t('Resets on the 1st of each month') : t('One-time data limit')}</div>`
          : html`<div style="font-size:18px;font-weight:600">${t('No data limit')}</div>`}
        <div class="stat-sub">${icon('calendar')}${c.expiresAt ? html`${c.enabled || c.disabledReason !== 'expired' ? t('Expires {when}', { when: timeUntil(c.expiresAt) }) : t('Expired')} · ${fmtDateTime(c.expiresAt)}` : t('Never expires')}</div>
      </div>`);
  }

  function renderDetails() {
    const s = ifaceOf();
    const keepalive = c.keepalive ?? s.keepalive;
    const mtu = c.mtu || s.mtu;
    $('[data-details]').innerHTML = String(html`<dl class="kv">
      <dt>${t('Status')}</dt><dd>${statusHtml(c)}</dd>
      <dt>${t('Group')}</dt><dd>${c.groupName ? html`<a href="#/clients?group=${c.groupId}">${groupChip(c.groupName, c.groupColor)}</a>` : html`<span class="muted">${t('No group')}</span>`}</dd>
      ${ifs.length > 1 ? html`<dt>${t('Network')}</dt><dd><a href="#/networks/${s.id}">${s.iface}</a> <span class="muted small">${t('port {port}', { port: s.port })}</span></dd>` : ''}
      <dt>${t('VPN address')}</dt><dd>${copyable(c.address.split('/')[0])}</dd>
      ${c.address6 ? html`<dt>IPv6</dt><dd>${copyable(c.address6.split('/')[0])}</dd>` : ''}
      ${c.routedIps ? html`<dt>${t('Networks behind')}</dt><dd><code>${c.routedIps}</code></dd>` : ''}
      ${c.exit ? html`<dt>${t('Internet exit')}</dt><dd>${exitSummary(c)}</dd>` : ''}
      ${c.exitVia ? html`<dt>${t('Goes out through')}</dt><dd><div><a href="#/clients/${c.exitVia.id}">${c.exitVia.name}</a>${c.exitVia.online ? '' : html`<div class="muted small">${c.exitVia.fallback ? t('(offline: goes out directly from this server for now)') : t('(offline: no internet until it is back)')}</div>`}</div></dd>` : ''}
      <dt>${t('Access')}</dt><dd>${c.firewall ? html`<span>${th('Only {rules}', { rules: html`<code>${c.firewall}</code>` })}</span>` : t('Everything the network allows')}</dd>
      <dt>${t('Last endpoint')}</dt><dd>${c.endpoint ? html`<code>${c.endpoint}</code>` : html`<span class="muted">${t('Unknown')}</span>`}</dd>
      <dt>${t('Public key')}</dt><dd>${copyable(c.publicKey)}</dd>
      <dt>${t('Private key')}</dt><dd>${c.keyMode === 'device' ? t('Kept on the device') : t('Generated on the server')}</dd>
      <dt>${t('Preshared key')}</dt><dd>${c.hasPresharedKey ? t('Yes') : t('No')}</dd>
      <dt>Allowed IPs</dt><dd><code>${c.allowedIps || s.allowedIps}</code>${c.allowedIps ? '' : html`<span class="muted small">${t('default')}</span>`}</dd>
      <dt>DNS</dt><dd><code>${c.dns || s.dns || t('None')}</code>${c.dns ? '' : html`<span class="muted small">${t('default')}</span>`}</dd>
      <dt>Keepalive</dt><dd>${keepalive ? `${keepalive}s` : t('Off')}</dd>
      <dt>MTU</dt><dd>${mtu || t('Automatic')}${c.mtu ? '' : html`<span class="muted small">${t('default')}</span>`}</dd>
      ${c.peerEndpoint ? html`<dt>${t('Server connects to')}</dt><dd><code>${c.peerEndpoint}</code></dd>` : ''}
      ${c.peerKeepalive ? html`<dt>${t('Server keepalive')}</dt><dd>${c.peerKeepalive}s</dd>` : ''}
      ${c.note ? html`<dt>${t('Note')}</dt><dd>${c.note}</dd>` : ''}
      <dt>${t('Created')}</dt><dd>${fmtDateTime(c.createdAt)}</dd>
      <dt>${t('Share links')}</dt><dd>${c.shareLinks ? t('{n} active', { n: c.shareLinks }) : t('None')}</dd>
    </dl>`);
  }

  async function loadAnalytics() {
    for (const b of root.querySelectorAll('[data-range]')) b.classList.toggle('active', b.dataset.range === range);
    const a = await get(`/api/clients/${id}/analytics?range=${range}&tz=${tz()}`);
    chart.setOptions(rangeFormat(range));
    chart.update(a.series);
    $('[data-range-sub]').textContent = rangeLabel[range];
    $('[data-range-stats]').innerHTML = String(html`
      <span>${th('Total {value}', { value: html`<strong>${fmtBytes(a.totals.down + a.totals.up)}</strong>` })}</span>
      <span class="key"><span class="swatch sw-down"></span>${th('Download {value}', { value: html`<strong>${fmtBytes(a.totals.down)}</strong>` })}</span>
      <span class="key"><span class="swatch sw-up"></span>${th('Upload {value}', { value: html`<strong>${fmtBytes(a.totals.up)}</strong>` })}</span>
      <span>${a.sessions === 1 ? t('{n} connection', { n: a.sessions }) : t('{n} connections', { n: a.sessions })}</span>
      <span>${t('Online {duration}', { duration: fmtDuration(a.onlineMs) })}</span>`);
    heatmap($('[data-heatmap]'), a.heatmap);
  }

  async function loadLists() {
    const [sessions, events] = await Promise.all([
      get(`/api/sessions?client=${id}&limit=12`),
      get(`/api/events?client=${id}&limit=10`),
    ]);
    $('[data-sessions]').innerHTML = String(sessionTable(sessions, { showClient: false }));
    $('[data-events]').innerHTML = String(eventList(events));
  }

  async function refresh() {
    c = await get(`/api/clients/${id}`);
    header();
    renderTiles();
    renderDetails();
    loadLists().catch(() => {});
  }

  renderTiles();
  renderDetails();
  await Promise.all([loadAnalytics(), loadLists()]);

  const t1 = setInterval(async () => {
    if (document.hidden || document.querySelector('.menu, .modal-backdrop')) return;
    try {
      c = await get(`/api/clients/${id}`);
      renderTiles();
    } catch { /* deleted or offline */ }
  }, 5000);
  const t2 = setInterval(() => { if (!document.hidden) { loadAnalytics().catch(() => {}); loadLists().catch(() => {}); } }, 60000);

  return () => {
    clearInterval(t1);
    clearInterval(t2);
    offActions();
    chart.destroy();
  };
}
