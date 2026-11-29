// Monitoring: who connected from where, which sites they looked up and where their data went.
// Also the place to block websites, addresses and ports (the Blocking tab and the Block buttons).

import { get, put, post, del } from '../api.js';
import {
  html, icon, button, chip, on, t, tServer, fmtBytes, fmtNum, fmtDateTime, fmtDuration, fmtTime,
  debounce, modal, busy, toast, tz, locale, confirmDialog, downloadCsv, showFormError,
} from '../ui.js';
import { statTile, eventStyle } from './common.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const PAGE = 100;

const RANGES = [
  { key: '1h', label: t('1 hour'), ms: HOUR },
  { key: '24h', label: t('24 hours'), ms: DAY },
  { key: '7d', label: t('7 days'), ms: 7 * DAY },
  { key: '30d', label: t('30 days'), ms: 30 * DAY },
  { key: 'custom', label: t('Custom') },
];
const TABS = [
  { key: 'sites', label: t('Websites'), icon: 'globe' },
  { key: 'traffic', label: t('Traffic'), icon: 'activity' },
  { key: 'connections', label: t('Connections'), icon: 'plug' },
  { key: 'timeline', label: t('Timeline'), icon: 'clock' },
  { key: 'log', label: t('Audit log'), icon: 'activity' },
  { key: 'block', label: t('Blocking'), icon: 'ban' },
];
const EVENT_TYPES = [
  { key: '', label: t('All events') },
  { key: 'client', label: t('Clients') },
  { key: 'auth', label: t('Sign-ins & password') },
  { key: 'settings', label: t('Settings') },
  { key: 'server', label: t('Server, interfaces & updates') },
  { key: 'group', label: t('Groups') },
  { key: 'backup', label: t('Backup & import') },
  { key: 'monitor', label: t('Monitoring') },
  { key: 'block', label: t('Blocking') },
];
const RETENTION = [7, 14, 30, 90, 180, 365];

// Well-known ports, so "443" reads as "HTTPS"
const SERVICES = {
  20: 'FTP', 21: 'FTP', 22: 'SSH', 23: 'Telnet', 25: 'SMTP', 53: 'DNS', 80: 'HTTP', 110: 'POP3', 123: 'NTP', 143: 'IMAP',
  443: 'HTTPS', 445: 'SMB', 465: 'SMTPS', 587: 'SMTP', 853: 'DNS over TLS', 993: 'IMAPS', 995: 'POP3S', 1194: 'OpenVPN',
  1433: 'SQL Server', 3306: 'MySQL', 3389: 'Remote Desktop', 3478: 'STUN', 5060: 'SIP', 5222: 'XMPP', 5228: 'Google Play',
  5432: 'PostgreSQL', 5900: 'VNC', 6379: 'Redis', 8080: 'HTTP', 8443: 'HTTPS', 19302: 'Google Meet', 51820: 'WireGuard',
};
const service = (proto, port) => (proto === 'udp' && port === 443 ? 'QUIC' : SERVICES[port] || '');

const ipOnly = (endpoint) => String(endpoint || '').replace(/^\[([^\]]+)\]:\d+$/, '$1').replace(/^([^:]+):\d+$/, '$1');

function toLocalInput(ts) {
  const d = new Date(ts - new Date(ts).getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
}

function loadPrefs() {
  try { return JSON.parse(localStorage.getItem('wgui-monitor') || '{}'); } catch { return {}; }
}
function savePrefs(p) {
  try { localStorage.setItem('wgui-monitor', JSON.stringify({ range: p.range, sitesBy: p.sitesBy, trafficBy: p.trafficBy })); } catch { /* private mode */ }
}

export async function mount({ root, setHeader, query }) {
  const prefs = { range: '24h', sitesBy: 'base', trafficBy: 'destination', ...loadPrefs() };
  const st = {
    tab: TABS.some((x) => x.key === query.tab) ? query.tab : 'sites',
    range: RANGES.some((r) => r.key === query.range) ? query.range : prefs.range,
    from: Number(query.from) || Date.now() - DAY,
    to: Number(query.to) || Date.now(),
    who: query.client ? `c:${query.client}` : query.group ? `g:${query.group}` : '',
    q: query.q || '',
    type: EVENT_TYPES.some((x) => x.key === query.type) ? query.type : '',
    sitesBy: prefs.sitesBy,
    trafficBy: prefs.trafficBy,
    blocked: query.blocked === '1', // Websites tab: only sites with blocked lookups
  };
  let mon = await get('/api/monitor');
  const [clients, groupList] = await Promise.all([get('/api/clients').catch(() => []), get('/api/groups').catch(() => ({}))]);
  const groups = groupList.groups || [];

  setHeader({
    title: t('Monitoring'),
    description: t('Who connected from where, which sites they used and where their data went.'),
    actions: html`${button({ label: t('Export CSV'), icon: 'download', compact: true, attrs: { 'data-export': true } })}
      ${button({ label: t('Monitoring settings'), icon: 'settings', iconOnly: true, attrs: { 'data-settings': true } })}`,
  });

  const whoOptions = html`<option value="">${t('All clients')}</option>
    ${groups.length ? html`<optgroup label="${t('Groups')}">${groups.map((g) => html`<option value="g:${g.id}">${g.name}</option>`)}</optgroup>` : ''}
    <optgroup label="${t('Clients')}">${clients.map((c) => html`<option value="c:${c.id}">${c.name}${c.monitor === false ? ` (${t('not monitored')})` : ''}</option>`)}</optgroup>`;

  root.innerHTML = String(html`
    <div data-status></div>
    <div class="toolbar mon-toolbar">
      <div class="seg" role="tablist" aria-label="${t('Time range')}" data-ranges>${RANGES.map((r) => html`<button type="button" role="tab" data-range="${r.key}">${r.label}</button>`)}</div>
      <div class="mon-custom" data-custom hidden>
        <input class="input" type="datetime-local" data-from aria-label="${t('Start time')}">
        <span class="muted">${t('to')}</span>
        <input class="input" type="datetime-local" data-to aria-label="${t('End time')}">
      </div>
      <select class="select mon-who" data-who aria-label="${t('Filter by client or group')}">${whoOptions}</select>
      <div class="search">${icon('search')}<input class="input" type="search" data-q placeholder="${t('Search a site, address or IP…')}" aria-label="${t('Search')}"></div>
    </div>
    <div class="grid cols-4" data-tiles></div>
    <nav class="page-tabs mon-tabs" aria-label="${t('Monitoring sections')}" data-tabs>${TABS.map((x) => html`<a href="#/monitor?tab=${x.key}" data-tab="${x.key}">${icon(x.icon)}${x.label}</a>`)}</nav>
    <section class="card" data-body></section>`);
  const $ = (s) => root.querySelector(s);
  $('[data-who]').value = st.who;
  $('[data-q]').value = st.q;

  // ------------------------------------------------------------ state
  function window_() {
    if (st.range === 'custom') return { from: st.from, to: st.to };
    const r = RANGES.find((x) => x.key === st.range);
    const to = Date.now();
    return { from: to - r.ms, to };
  }
  function params(extra = {}) {
    const p = new URLSearchParams({ ...window_(), ...extra });
    if (st.who.startsWith('c:')) p.set('client', st.who.slice(2));
    if (st.who.startsWith('g:')) p.set('group', st.who.slice(2));
    if (st.q && !('q' in extra)) p.set('q', st.q);
    for (const [k, v] of [...p]) if (v === '' || v === undefined) p.delete(k);
    return p;
  }
  function syncUrl() {
    if (!/^#\/monitor(\?|$)/.test(location.hash)) return; // the user already moved on to another page
    const p = new URLSearchParams();
    if (st.tab !== 'sites') p.set('tab', st.tab);
    if (st.range !== prefs.range || st.range === 'custom') p.set('range', st.range);
    if (st.range === 'custom') { p.set('from', String(st.from)); p.set('to', String(st.to)); }
    if (st.who.startsWith('c:')) p.set('client', st.who.slice(2));
    if (st.who.startsWith('g:')) p.set('group', st.who.slice(2));
    if (st.q) p.set('q', st.q);
    if (st.tab === 'log' && st.type) p.set('type', st.type);
    if (st.tab === 'sites' && st.blocked) p.set('blocked', '1');
    const qs = p.toString();
    history.replaceState(null, '', `#/monitor${qs ? `?${qs}` : ''}`);
  }
  const clientName = (id) => clients.find((c) => c.id === Number(id))?.name;

  // ------------------------------------------------------------ status
  function renderStatus() {
    const s = mon.settings;
    const box = $('[data-status]');
    const notes = [];
    if (!s.enabled && st.tab !== 'block') {
      notes.push(html`<div class="banner info">${icon('eye')}<div class="grow">
        <strong>${t('Monitoring is off.')}</strong> ${t('Connections are still recorded. Turn it on to also log the sites people look up and the addresses they connect to.')}</div>
        ${button({ label: t('Turn on'), variant: 'primary', size: 'sm', attrs: { 'data-turn-on': true } })}</div>`);
    } else if (!mon.simulated) {
      const errs = Object.entries(mon.dns?.errors || {});
      if (s.dns && errs.length) {
        notes.push(html`<div class="banner warning">${icon('alert')}<div class="grow">${t('The DNS server cannot listen on {addresses}: sites are not logged there.', { addresses: errs.map(([a, why]) => `${a} (${tServer(why)})`).join(', ') })}</div></div>`);
      }
      if (s.flows && mon.flows?.error) {
        notes.push(html`<div class="banner warning">${icon('alert')}<div class="grow">${t('Connection log: {error}', { error: tServer(mon.flows.error) })}</div></div>`);
      }
      if (mon.firewallError) {
        notes.push(html`<div class="banner critical">${icon('alert')}<div class="grow">${tServer(mon.firewallError)}</div></div>`);
      }
    }
    box.innerHTML = notes.length ? String(html`<div class="stack" style="gap:10px">${notes}</div>`) : '';
  }

  // ------------------------------------------------------------- tiles
  async function renderTiles() {
    const s = await get(`/api/monitor/summary?${params({ q: '' })}`).catch(() => null);
    if (!s) { $('[data-tiles]').innerHTML = ''; return; }
    $('[data-tiles]').innerHTML = String(html`
      ${statTile({ label: t('Connections'), iconName: 'plug', value: fmtNum(s.sessions), sub: t('sessions in this period') })}
      ${statTile({ label: t('Websites'), iconName: 'globe', value: fmtNum(s.sites), sub: t('{n} lookups', { n: fmtNum(s.lookups) }) })}
      ${statTile({ label: t('Destinations'), iconName: 'network', value: fmtNum(s.destinations), sub: t('{n} connections', { n: fmtNum(s.connections) }) })}
      ${statTile({ label: t('Data'), iconName: 'arrowDown', value: fmtBytes(s.down), sub: html`${icon('arrowUp')} ${fmtBytes(s.up)} ${t('sent')}` })}`);
  }

  // ------------------------------------------------------------- lists
  let rows = [];
  let total = 0;
  let extra = {};
  let loading = 0;

  const emptyState = (ic, title, text) => html`<div class="empty">${icon(ic)}<h3>${title}</h3><div>${text}</div></div>`;
  const moreButton = () => (rows.length < total
    ? html`<div class="mon-more">${button({ label: t('Load more'), size: 'sm', attrs: { 'data-more': true } })}
      <span class="muted small">${t('{shown} of {total}', { shown: fmtNum(rows.length), total: fmtNum(total) })}</span></div>`
    : '');
  const filtered = () => !!(st.q || st.who);
  const cardHead = (title, right = '') => html`<div class="card-head"><h2>${title}</h2><span class="spacer"></span>${right}</div>`;
  const seg = (name, value, options) => html`<div class="seg" role="tablist" data-seg="${name}">${options.map(([k, label]) => html`<button type="button" role="tab" data-v="${k}" class="${value === k ? 'active' : ''}" aria-selected="${value === k}">${label}</button>`)}</div>`;
  const whoCell = (id, name, deleted) => (deleted
    ? html`<span class="muted">${name || t('Deleted client')} (${t('deleted')})</span>`
    : html`<a href="#/clients/${id}">${name || clientName(id) || `#${id}`}</a>`);
  const bar = (v, max) => html`<span class="mon-bar" aria-hidden="true"><span style="width:${Math.max(2, Math.round((v / (max || 1)) * 100))}%"></span></span>`;

  /** The small Block button at the end of a row. */
  const blockButton = (value) => button({ label: t('Block {what}…', { what: value }), icon: 'ban', iconOnly: true, size: 'sm', variant: 'ghost', attrs: { 'data-block': value } });
  const actionsHead = html`<th class="mon-act"><span class="sr-only">${t('Actions')}</span></th>`;

  function sitesView() {
    const body = $('[data-body]');
    const max = rows[0]?.queries || 1;
    const head = cardHead(html`${t('Websites')} <span class="count">${fmtNum(total)}</span>`, html`
      ${chip({ label: html`${icon('ban')}${t('Blocked')}`, active: st.blocked, attrs: { 'data-blocked-only': true, 'aria-pressed': String(st.blocked), title: t('Only sites with blocked lookups') } })}
      ${seg('sitesBy', st.sitesBy, [['base', t('By website')], ['domain', t('Full names')]])}`);
    if (!rows.length && st.blocked) { body.innerHTML = String(html`${head}${emptyState('ban', t('Nothing was blocked in this period'), t('Blocked lookups appear here: sites blocked by a rule and attempts to switch to encrypted DNS.'))}`); return; }
    if (!mon.settings.enabled && !rows.length) { body.innerHTML = String(html`${head}${emptyState('globe', t('No sites logged'), t('Turn on monitoring to see which sites people look up.'))}`); return; }
    if (!rows.length) { body.innerHTML = String(html`${head}${emptyState('globe', filtered() ? t('Nothing matches these filters') : t('No lookups in this period'), filtered() ? t('Try another client, group or search.') : t('Sites appear here as soon as someone browses through the VPN.'))}`); return; }
    body.innerHTML = String(html`${head}<div class="table-wrap"><table class="table mon-table">
      <thead><tr><th>${st.sitesBy === 'base' ? t('Website') : t('Domain')}</th><th class="num">${t('Lookups')}</th><th class="num hide-sm">${t('Clients')}</th><th class="hide-sm">${t('Last lookup')}</th>${actionsHead}</tr></thead>
      <tbody>${rows.map((r) => html`<tr class="clickable" data-site="${r.name}" tabindex="0">
        <td><div class="mon-name"><strong class="mono-ish">${r.name}</strong>${r.blocked ? html`<span class="badge warning" title="${t('Lookups blocked by a rule, or attempts to switch to encrypted DNS')}">${icon('ban')}${t('{n} blocked', { n: fmtNum(r.blocked) })}</span>` : ''}</div>
          ${st.sitesBy === 'base' && r.names > 1 ? html`<div class="muted small">${t('{n} names', { n: r.names })}</div>` : st.sitesBy === 'domain' && r.base !== r.name ? html`<div class="muted small">${r.base}</div>` : ''}</td>
        <td class="num nowrap"><div class="mon-count">${bar(r.queries, max)}${fmtNum(r.queries)}</div></td>
        <td class="num hide-sm">${fmtNum(r.clients)}</td>
        <td class="nowrap hide-sm" title="${fmtDateTime(r.lastSeen)}">${fmtDateTime(r.lastSeen)}</td>
        <td class="mon-act">${blockButton(r.name)}</td></tr>`)}</tbody></table></div>${moreButton()}`);
  }

  function trafficView() {
    const body = $('[data-body]');
    const by = st.trafficBy;
    const head = cardHead(html`${t('Traffic')} <span class="count">${fmtNum(total)}</span>`, html`
      <span class="mon-totals hide-sm">${t('{n} connections', { n: fmtNum(extra.connections || 0) })}
        <span>${icon('arrowDown')}${fmtBytes(extra.down || 0)}</span><span>${icon('arrowUp')}${fmtBytes(extra.up || 0)}</span></span>
      ${seg('trafficBy', by, [['destination', t('Address')], ['domain', t('Domain')], ['port', t('Port')]])}`);
    if (!rows.length) {
      body.innerHTML = String(html`${head}${!mon.settings.enabled ? emptyState('activity', t('No traffic logged'), t('Turn on monitoring to see where data goes.'))
        : emptyState('activity', filtered() ? t('Nothing matches these filters') : t('No traffic in this period'), filtered() ? t('Try another client, group or search.') : t('Connections are listed when they close.'))}`);
      return;
    }
    const max = Math.max(...rows.map((r) => r.up + r.down), 1);
    const what = (r) => {
      if (by === 'port') {
        const svc = service(r.proto, r.port);
        return html`<strong>${r.port || r.proto.toUpperCase()}</strong> <span class="badge">${r.proto.toUpperCase()}</span>${svc ? html` <span class="muted">${svc}</span>` : ''}
          <div class="muted small">${t('{n} addresses', { n: fmtNum(r.destinations) })}</div>`;
      }
      if (by === 'domain') {
        return html`<strong>${r.name}</strong><div class="muted small">${t('{n} addresses', { n: fmtNum(r.destinations) })} · ${t('ports {list}', { list: (r.ports || []).slice(0, 6).join(', ') })}</div>`;
      }
      const svc = service(r.proto, r.port);
      return html`${r.domain ? html`<strong>${r.domain}</strong>` : html`<strong class="muted">${t('Unknown name')}</strong>`}
        <div class="small"><code>${r.address.includes(':') ? `[${r.address}]` : r.address}${r.port ? `:${r.port}` : ''}</code> <span class="muted">${r.proto.toUpperCase()}${svc ? ` · ${svc}` : ''}</span></div>`;
    };
    body.innerHTML = String(html`${head}<div class="table-wrap"><table class="table mon-table">
      <thead><tr><th>${by === 'port' ? t('Port') : by === 'domain' ? t('Domain') : t('Destination')}</th><th class="num">${t('Data')}</th><th class="num hide-sm">${t('Connections')}</th><th class="num hide-sm">${t('Clients')}</th><th class="hide-sm">${t('Last connection')}</th>${actionsHead}</tr></thead>
      <tbody>${rows.map((r) => html`<tr>
        <td class="mon-what">${what(r)}</td>
        <td class="num nowrap"><div class="mon-count">${bar(r.up + r.down, max)}${fmtBytes(r.up + r.down)}</div>
          <div class="mon-split" title="${t('Download')} / ${t('Upload')}"><span>${icon('arrowDown')}${fmtBytes(r.down)}</span><span>${icon('arrowUp')}${fmtBytes(r.up)}</span></div></td>
        <td class="num hide-sm">${fmtNum(r.connections)}</td>
        <td class="num hide-sm">${fmtNum(r.clients)}</td>
        <td class="nowrap hide-sm">${fmtDateTime(r.lastSeen)}</td>
        <td class="mon-act">${blockButton(blockValue(r))}</td></tr>`)}</tbody></table></div>${moreButton()}`);
  }
  /** What the Block button of a traffic row blocks: the name when we know it, else the address or port. */
  function blockValue(r) {
    if (st.trafficBy === 'port') return r.port ? `any:${r.port}/${r.proto}` : `any/${r.proto}`;
    if (st.trafficBy === 'domain') return r.name;
    return r.domain || r.address;
  }

  function connectionsView() {
    const body = $('[data-body]');
    const head = cardHead(html`${t('Connections')} <span class="count">${fmtNum(total)}</span>`, html`<span class="muted small hide-sm">${t('Every IP a session came from, including network changes')}</span>`);
    if (!rows.length) {
      body.innerHTML = String(html`${head}${emptyState('plug', filtered() ? t('Nothing matches these filters') : t('No connections in this period'), filtered() ? t('Try another client, group or search.') : t('Connections appear once a device completes a handshake.'))}`);
      return;
    }
    body.innerHTML = String(html`${head}<div class="table-wrap"><table class="table mon-table">
      <thead><tr><th>${t('Client')}</th><th>${t('Connected')}</th><th>${t('Duration')}</th><th>${t('Public IP')}</th><th class="num hide-sm">${t('Download')}</th><th class="num hide-sm">${t('Upload')}</th></tr></thead>
      <tbody>${rows.map((s) => {
        const ips = s.endpoints.length ? s.endpoints : s.endpoint ? [{ ts: s.startedAt, endpoint: s.endpoint }] : [];
        const live = !s.endedAt;
        return html`<tr>
          <td>${whoCell(s.clientId, s.clientName, s.clientDeleted)}</td>
          <td class="nowrap">${fmtDateTime(s.startedAt)}</td>
          <td class="nowrap">${live ? html`<span class="status online"><span class="dot online"></span>${t('Connected')}</span>` : fmtDuration((s.endedAt || s.lastSeen) - s.startedAt)}</td>
          <td><div class="mon-ips">${ips.length ? ips.map((e, i) => html`${i ? html`<span class="mon-ip-change" title="${fmtDateTime(e.ts)}">${icon('chevronRight')}<span class="muted small">${fmtTime(e.ts)}</span></span>` : ''}<code>${ipOnly(e.endpoint)}</code>`) : html`<span class="muted">${t('Unknown')}</span>`}</div></td>
          <td class="num nowrap hide-sm">${fmtBytes(s.down)}</td>
          <td class="num nowrap hide-sm">${fmtBytes(s.up)}</td></tr>`;
      })}</tbody></table></div>${moreButton()}`);
  }

  const TL = {
    connect: ['plug', 'good', (i) => t('Connected from {ip}', { ip: ipOnly(i.endpoint) || t('an unknown address') })],
    disconnect: ['power', '', (i) => t('Disconnected after {time}. {down} received, {up} sent.', { time: fmtDuration(i.duration), down: fmtBytes(i.down), up: fmtBytes(i.up) })],
    roam: ['globe', 'warning', (i) => t('Public IP changed to {ip}', { ip: ipOnly(i.endpoint) })],
    event: [null, null, (i) => html`${tServer(i.message)}${i.actor ? html` <span class="muted">· ${i.actor === 'system' ? t('automatic') : i.actor}</span>` : ''}`],
    dns: ['search', '', (i) => html`${t('{n} lookups, {sites} sites', { n: fmtNum(i.queries), sites: fmtNum(i.sites) })}: <span class="mon-sites">${i.top.join(', ')}${i.sites > i.top.length ? ', …' : ''}</span>`],
    traffic: ['activity', '', (i) => html`${t('{n} connections to {d} addresses. {down} received, {up} sent.', { n: fmtNum(i.conns), d: fmtNum(i.destinations), down: fmtBytes(i.down), up: fmtBytes(i.up) })}${i.top.length ? html` <span class="mon-sites">${i.top.join(', ')}</span>` : ''}`],
  };

  function timelineView() {
    const body = $('[data-body]');
    const id = st.who.startsWith('c:') ? st.who.slice(2) : '';
    const head = cardHead(html`${t('Timeline')}${id ? html` <span class="muted">· ${extra.client?.name || clientName(id) || ''}</span>` : ''}`);
    if (!id) {
      body.innerHTML = String(html`${head}${emptyState('clock', t('Choose a client'), t('The timeline shows one client at a time: connections, IP changes, changes made by admins, and per hour the sites it used and where its data went.'))}
        <div class="mon-pick"><select class="select" data-pick aria-label="${t('Client')}"><option value="">${t('Choose a client…')}</option>${clients.map((c) => html`<option value="c:${c.id}">${c.name}</option>`)}</select></div>`);
      return;
    }
    if (!rows.length) { body.innerHTML = String(html`${head}${emptyState('clock', t('Nothing in this period'), t('Try a longer time range.'))}`); return; }
    const days = [];
    for (const i of rows) {
      const key = new Date(i.ts).toDateString();
      if (!days.length || days.at(-1).key !== key) days.push({ key, ts: i.ts, items: [] });
      days.at(-1).items.push(i);
    }
    const hourLabel = (ts) => `${fmtTime(ts)}–${fmtTime(ts + HOUR)}`;
    body.innerHTML = String(html`${head}<div class="mon-timeline">${days.map((d) => html`
      <div class="mon-day"><h3>${new Date(d.ts).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
        <ol>${d.items.map((i) => {
          let [ic, tone, text] = TL[i.kind] || ['info', '', () => ''];
          if (i.kind === 'event') [ic, tone] = eventStyle(i.type);
          const hourly = i.kind === 'dns' || i.kind === 'traffic';
          return html`<li class="mon-ev ${i.kind}"><span class="mon-ev-time">${hourly ? hourLabel(i.ts) : fmtTime(i.ts)}</span>
            <span class="ev-icon ${tone}">${icon(ic)}</span><span class="mon-ev-text">${text(i)}</span></li>`;
        })}</ol></div>`)}</div>
      ${rows.length >= 300 ? html`<div class="mon-more"><span class="muted small">${t('Showing the latest 300 entries. Narrow the time range to see older ones.')}</span></div>` : ''}`);
  }

  function logView() {
    const body = $('[data-body]');
    const head = cardHead(html`${t('Audit log')} <span class="count">${fmtNum(total)}</span>`,
      html`<select class="select mon-type" data-type aria-label="${t('Filter by event type')}">${EVENT_TYPES.map((x) => html`<option value="${x.key}" ${x.key === st.type ? 'selected' : ''}>${x.label}</option>`)}</select>`);
    if (!rows.length) {
      body.innerHTML = String(html`${head}${emptyState('activity', filtered() || st.type ? t('Nothing matches these filters') : t('Nothing in this period'), t('Sign-ins, changes and automatic actions (expiry, data limits) appear here.'))}`);
      return;
    }
    body.innerHTML = String(html`${head}<div class="list">${rows.map((e) => {
      const [ic, tone] = eventStyle(e.type);
      const text = tServer(e.message);
      return html`<div class="list-item">
        <span class="ev-icon ${e.type === 'client.disable' && e.actor === 'system' ? 'critical' : tone}">${icon(ic)}</span>
        <div class="grow"><div class="mon-log-msg">${e.clientId && e.clientName && !e.type.endsWith('delete') ? html`<a href="#/clients/${e.clientId}" style="color:inherit">${text}</a>` : text}</div>
          <div class="meta">${fmtDateTime(e.ts)}${e.actor ? html` · ${e.actor === 'system' ? t('automatic') : e.actor}` : ''}</div></div></div>`;
    })}</div>${moreButton()}`);
  }

  // ------------------------------------------------------------ blocking
  const clientById = (id) => clients.find((c) => c.id === Number(id));
  /** The rules that matter for the client or group chosen at the top (all rules when none is). */
  function visibleRules(all) {
    let list = all;
    if (st.who.startsWith('c:')) {
      const c = clientById(st.who.slice(2));
      list = list.filter((r) => r.scope === 'all' || (r.scope === 'group' && c && r.targetId === c.groupId) || (r.scope === 'client' && c && r.targetId === c.id));
    } else if (st.who.startsWith('g:')) {
      const g = Number(st.who.slice(2));
      list = list.filter((r) => r.scope === 'all' || (r.scope === 'group' && r.targetId === g) || (r.scope === 'client' && r.targetGroupId === g));
    }
    const q = st.q.toLowerCase();
    if (q) list = list.filter((r) => [r.value, r.note, r.targetName].some((v) => String(v || '').toLowerCase().includes(q)));
    return list;
  }
  const scopeCell = (r) => {
    if (r.scope === 'group') return html`<span class="mon-scope">${icon('dashboard')}${t('Group')} <strong>${r.targetName}</strong></span>`;
    if (r.scope === 'client') return html`<span class="mon-scope">${icon('user')}<a href="#/clients/${r.targetId}">${r.targetName}</a></span>`;
    return html`<span class="mon-scope">${icon('clients')}${t('Everyone')}</span>`;
  };

  function blockView() {
    const body = $('[data-body]');
    const all = extra.rules || [];
    const list = visibleRules(all);
    const addBtn = button({ label: t('Add rule'), icon: 'plus', variant: 'primary', size: 'sm', attrs: { 'data-add-rule': true } });
    const head = cardHead(html`${t('Blocking rules')} <span class="count">${fmtNum(list.length)}</span>`, addBtn);
    const domainRules = all.some((r) => r.kind === 'domain');
    const notes = [];
    if (extra.simulated && all.length) notes.push(html`<div class="banner info">${icon('info')}<div class="grow">${t('Demo: rules are saved but nothing is really blocked.')}</div></div>`);
    else if (domainRules && !extra.active?.dns) notes.push(html`<div class="banner warning">${icon('alert')}<div class="grow">${t('The DNS server is not running yet, so website rules do not work yet.')}</div></div>`);
    if (domainRules && extra.settings && !extra.settings.forceDns) {
      notes.push(html`<div class="banner warning">${icon('alert')}<div class="grow">${t('Devices set to another DNS server (like 8.8.8.8) can still reach blocked websites. Turn on "Send every DNS query through this server".')}</div>
        ${button({ label: t('Settings'), size: 'sm', attrs: { 'data-open-settings': true } })}</div>`);
    }
    const help = html`<div class="mon-block-help muted small">${t('Blocking a website also blocks every name under it: facebook.com covers www.facebook.com and m.facebook.com. A rule for one client beats its group, a group beats everyone, and Allow makes an exception.')}</div>`;
    const top = html`${notes.length ? html`<div class="stack mon-block-notes" style="gap:10px">${notes}</div>` : ''}${help}`;
    if (!all.length) {
      body.innerHTML = String(html`${head}${top}<div class="empty">${icon('ban')}<h3>${t('No blocking rules yet')}</h3>
        <div>${t('Block a website, an IP address or a port for every client, a group or one client. You can also block straight from the Websites and Traffic tabs.')}</div>
        <div class="empty-actions">${button({ label: t('Add rule'), icon: 'plus', variant: 'primary', attrs: { 'data-add-rule': true } })}</div></div>`);
      return;
    }
    if (!list.length) { body.innerHTML = String(html`${head}${top}${emptyState('ban', t('Nothing matches these filters'), t('Try another client, group or search.'))}`); return; }
    body.innerHTML = String(html`${head}${top}<div class="table-wrap"><table class="table mon-table">
      <thead><tr><th>${t('Website, IP or port')}</th><th class="hide-sm">${t('Applies to')}</th><th class="hide-sm">${t('Action')}</th><th class="num hide-sm">${t('Blocked lookups')}</th><th class="hide-sm">${t('Added')}</th>${actionsHead}</tr></thead>
      <tbody>${list.map((r) => {
        const badge = r.action === 'allow' ? html`<span class="badge good">${icon('check')}${t('Allow')}</span>` : html`<span class="badge critical">${icon('ban')}${t('Block')}</span>`;
        return html`<tr>
        <td><div class="mon-name">${icon(r.kind === 'domain' ? 'globe' : 'network')}<strong class="mono-ish">${r.value}</strong></div>
          ${r.note ? html`<div class="muted small">${r.note}</div>` : ''}
          <div class="mon-rule-meta">${badge}${scopeCell(r)}</div></td>
        <td class="hide-sm">${scopeCell(r)}</td>
        <td class="hide-sm">${badge}</td>
        <td class="num hide-sm">${r.kind !== 'domain' ? html`<span class="muted small">${t('Firewall')}</span>`
          : r.action === 'allow' ? '' : html`${fmtNum(r.hits)}${r.lastHit ? html`<div class="muted small">${fmtDateTime(r.lastHit)}</div>` : ''}`}</td>
        <td class="nowrap hide-sm">${fmtDateTime(r.createdAt)}${r.createdBy ? html`<div class="muted small">${r.createdBy}</div>` : ''}</td>
        <td class="mon-act">${button({ label: t('Remove rule {what}', { what: r.value }), icon: 'trash', iconOnly: true, size: 'sm', variant: 'danger-ghost', attrs: { 'data-remove-rule': r.id } })}</td>
      </tr>`;
      })}</tbody></table></div>`);
  }

  const VIEWS = { sites: sitesView, traffic: trafficView, connections: connectionsView, timeline: timelineView, log: logView, block: blockView };

  async function fetchRows(offset) {
    if (st.tab === 'block') {
      const r = await get('/api/blocking');
      return { ...r, rows: r.rules, total: r.rules.length };
    }
    if (st.tab === 'sites') return get(`/api/monitor/domains?${params({ by: st.sitesBy, limit: PAGE, offset, blocked: st.blocked ? '1' : '' })}`);
    if (st.tab === 'traffic') return get(`/api/monitor/flows?${params({ by: st.trafficBy, limit: PAGE, offset })}`);
    if (st.tab === 'connections') return get(`/api/monitor/sessions?${params({ limit: PAGE, offset })}`);
    if (st.tab === 'log') return get(`/api/monitor/log?${params({ type: st.type, limit: PAGE, offset })}`);
    const id = st.who.startsWith('c:') ? st.who.slice(2) : '';
    if (!id) return { rows: [], total: 0 };
    const r = await get(`/api/monitor/timeline?${params({ limit: 300 })}`);
    return { rows: r.items, total: r.items.length, client: r.client };
  }

  /** The time range and the tiles mean nothing for the rules list: hide them there. */
  function tabChrome() {
    const rules = st.tab === 'block';
    $('[data-ranges]').hidden = rules;
    $('[data-custom]').hidden = rules || st.range !== 'custom';
    $('[data-tiles]').hidden = rules;
    $('[data-q]').placeholder = rules ? t('Search rules…') : t('Search a site, address or IP…');
  }

  async function load({ more = false } = {}) {
    const seq = ++loading;
    tabChrome();
    for (const a of root.querySelectorAll('[data-tab]')) {
      a.classList.toggle('active', a.dataset.tab === st.tab);
      if (a.dataset.tab === st.tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    }
    // On a phone the tabs scroll sideways: keep the active one in view
    const active = root.querySelector(`[data-tab="${st.tab}"]`);
    const bar = $('[data-tabs]');
    if (active && bar.scrollWidth > bar.clientWidth) bar.scrollLeft = active.offsetLeft - (bar.clientWidth - active.offsetWidth) / 2;
    if (!more) $('[data-body]').innerHTML = String(html`<div class="card-body"><div class="skeleton" style="height:180px"></div></div>`);
    try {
      const r = await fetchRows(more ? rows.length : 0);
      if (seq !== loading) return;
      rows = more ? [...rows, ...r.rows] : r.rows;
      total = r.total;
      extra = r;
      VIEWS[st.tab]();
    } catch (err) {
      if (seq !== loading) return;
      $('[data-body]').innerHTML = String(html`<div class="empty">${icon('alert')}<h3>${t('Could not load this list')}</h3><div>${err.message}</div></div>`);
    }
  }

  function refreshAll() {
    syncUrl();
    renderTiles();
    load();
  }

  function renderRange() {
    for (const b of root.querySelectorAll('[data-range]')) {
      b.classList.toggle('active', b.dataset.range === st.range);
      b.setAttribute('aria-selected', String(b.dataset.range === st.range));
    }
    $('[data-custom]').hidden = st.range !== 'custom';
    if (st.range === 'custom') {
      $('[data-from]').value = toLocalInput(st.from);
      $('[data-to]').value = toLocalInput(st.to);
    }
  }

  // ------------------------------------------------------------ events
  on($('[data-ranges]'), 'click', '[data-range]', (e, b) => {
    if (b.dataset.range === 'custom' && st.range !== 'custom') {
      const w = window_();
      st.from = w.from;
      st.to = w.to;
    }
    st.range = b.dataset.range;
    if (st.range !== 'custom') { prefs.range = st.range; savePrefs(prefs); }
    renderRange();
    refreshAll();
  });
  for (const sel of ['[data-from]', '[data-to]']) {
    $(sel).addEventListener('change', () => {
      const f = new Date($('[data-from]').value).getTime();
      const to = new Date($('[data-to]').value).getTime();
      if (!Number.isFinite(f) || !Number.isFinite(to) || f >= to) { toast(t('The start must be before the end'), 'error'); return; }
      st.from = f;
      st.to = to;
      refreshAll();
    });
  }
  $('[data-who]').addEventListener('change', (e) => { st.who = e.target.value; refreshAll(); });
  $('[data-q]').addEventListener('input', debounce((e) => { st.q = e.target.value.trim(); syncUrl(); load(); }, 300));
  on($('[data-tabs]'), 'click', '[data-tab]', (e, a) => {
    e.preventDefault();
    st.tab = a.dataset.tab;
    syncUrl();
    renderStatus();
    load();
  });
  on($('[data-body]'), 'click', '[data-seg] [data-v]', (e, b) => {
    const name = b.closest('[data-seg]').dataset.seg;
    st[name] = b.dataset.v;
    prefs[name] = b.dataset.v;
    savePrefs(prefs);
    load();
  });
  on($('[data-body]'), 'click', '[data-more]', (e, b) => busy(b, () => load({ more: true })));
  on($('[data-body]'), 'change', '[data-type]', (e, s) => { st.type = s.value; syncUrl(); load(); });
  on($('[data-body]'), 'change', '[data-pick]', (e, s) => { st.who = s.value; $('[data-who]').value = st.who; refreshAll(); });
  const openSite = (tr) => siteDetails(tr.dataset.site);
  on($('[data-body]'), 'click', '[data-site]', (e, tr) => { if (!e.target.closest('a, button')) openSite(tr); });
  on($('[data-body]'), 'keydown', '[data-site]', (e, tr) => { if (e.key === 'Enter' && e.target === tr) openSite(tr); });
  on($('[data-body]'), 'click', '[data-block]', (e, b) => blockDialog({ values: b.dataset.block }));
  on($('[data-body]'), 'click', '[data-add-rule]', () => blockDialog());
  on($('[data-body]'), 'click', '[data-open-settings]', () => openSettings());
  on($('[data-body]'), 'click', '[data-blocked-only]', () => { st.blocked = !st.blocked; syncUrl(); load(); });
  on($('[data-body]'), 'click', '[data-remove-rule]', async (e, b) => {
    const r = (extra.rules || []).find((x) => x.id === Number(b.dataset.removeRule));
    if (!r) return;
    const ok = await confirmDialog({
      title: t('Remove this rule?'),
      message: r.action === 'allow' ? t('{what} will no longer be an exception.', { what: r.value }) : t('{what} will no longer be blocked by this rule.', { what: r.value }),
      confirmLabel: t('Remove'),
      danger: true,
    });
    if (!ok) return;
    try {
      await del(`/api/blocking/rules/${r.id}`);
      toast(t('Rule removed'));
      load();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  document.querySelector('[data-export]')?.addEventListener('click', () => {
    if (st.tab === 'block') {
      const list = visibleRules(extra.rules || []);
      downloadCsv(`blocking-rules-${new Date().toISOString().slice(0, 10)}.csv`, [
        ['type', 'value', 'applies_to', 'target', 'action', 'note', 'blocked_lookups', 'last_blocked', 'added', 'added_by'],
        ...list.map((r) => [r.kind, r.value, r.scope, r.targetName || '', r.action, r.note, r.kind === 'domain' ? r.hits : '',
          r.lastHit ? new Date(r.lastHit).toLocaleString(locale) : '', new Date(r.createdAt).toLocaleString(locale), r.createdBy || '']),
      ]);
      return;
    }
    const endpoint = { sites: 'domains', traffic: 'flows', connections: 'sessions', timeline: 'timeline', log: 'log' }[st.tab];
    if (st.tab === 'timeline' && !st.who.startsWith('c:')) { toast(t('Choose a client first'), 'error'); return; }
    const by = st.tab === 'sites' ? { by: st.sitesBy } : st.tab === 'traffic' ? { by: st.trafficBy } : st.tab === 'log' ? { type: st.type } : {};
    const a = document.createElement('a');
    a.href = `/api/monitor/${endpoint}?${params({ ...by, format: 'csv', tz: String(tz()) })}`;
    a.download = '';
    document.body.append(a);
    a.click();
    a.remove();
  });
  const openSettings = (opts) => monitorSettings(mon, opts).then((next) => {
    if (!next) return;
    mon = next;
    renderStatus();
    refreshAll();
  });
  document.querySelector('[data-settings]')?.addEventListener('click', () => openSettings());
  on($('[data-status]'), 'click', '[data-turn-on]', () => openSettings({ turnOn: true }));

  // ---------------------------------------------------------- add a rule
  /** The "Add a blocking rule" dialog, filled in from where it was opened. */
  function blockDialog({ values = '', who = st.who, action = 'block' } = {}) {
    const preset = who || 'all';
    const scopeOptions = html`<option value="all" ${preset === 'all' ? 'selected' : ''}>${t('Everyone (all clients)')}</option>
      ${groups.length ? html`<optgroup label="${t('Groups')}">${groups.map((g) => html`<option value="g:${g.id}" ${preset === `g:${g.id}` ? 'selected' : ''}>${g.name}</option>`)}</optgroup>` : ''}
      <optgroup label="${t('Clients')}">${clients.map((c) => html`<option value="c:${c.id}" ${preset === `c:${c.id}` ? 'selected' : ''}>${c.name}</option>`)}</optgroup>`;
    const hints = {
      block: t('Matching websites and connections fail at once on the device. It can take a minute on devices that have the site open.'),
      allow: t('An exception: lets these through even when a wider rule blocks them, for example YouTube for one group while it is blocked for everyone.'),
    };
    let act = action;
    const m = modal({
      title: t('Add a blocking rule'),
      sub: t('Websites are blocked by the VPN DNS server, IP addresses and ports by the firewall. Only traffic that goes through the VPN is affected.'),
      wide: true,
      body: html`<form class="stack mon-block-form" style="gap:16px" data-form novalidate>
        <div class="field"><label for="bl-values">${t('Websites, IP addresses or ports')}</label>
          <textarea class="textarea mono" id="bl-values" name="values" rows="4" spellcheck="false" autocapitalize="off" autocomplete="off" placeholder="facebook.com&#10;tiktok.com&#10;203.0.113.0/24&#10;any:25/tcp">${values}</textarea>
          <div class="hint">${t('One per line. facebook.com also covers www.facebook.com and m.facebook.com. A port anywhere: any:25/tcp.')}</div></div>
        <div class="mon-block-row">
          <div class="field"><label for="bl-scope">${t('Applies to')}</label><select class="select" id="bl-scope" name="scope">${scopeOptions}</select></div>
          <div class="field"><span class="label" id="bl-act">${t('Action')}</span>
            <div class="seg" role="radiogroup" aria-labelledby="bl-act" data-act>${[['block', t('Block')], ['allow', t('Allow (exception)')]].map(([k, label]) => html`<button type="button" role="radio" data-v="${k}" class="${k === act ? 'active' : ''}" aria-checked="${k === act}">${label}</button>`)}</div></div>
        </div>
        <div class="hint" data-act-hint>${hints[act]}</div>
        <div class="field"><label for="bl-note">${t('Note (optional)')}</label>
          <input class="input" id="bl-note" name="note" maxlength="200" placeholder="${t('e.g. Company policy, request from HR')}"></div>
      </form>`,
      foot: html`${button({ label: t('Cancel'), attrs: { 'data-close': true } })}
        ${button({ label: t('Save rule'), variant: 'primary', attrs: { 'data-save': true } })}`,
    });
    const form = m.el.querySelector('[data-form]');
    const ta = form.elements.values;
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
    on(m.el, 'click', '[data-act] [data-v]', (e, b) => {
      act = b.dataset.v;
      for (const x of m.el.querySelectorAll('[data-act] [data-v]')) {
        x.classList.toggle('active', x === b);
        x.setAttribute('aria-checked', String(x === b));
      }
      m.el.querySelector('[data-act-hint]').textContent = hints[act];
    });
    m.el.querySelector('[data-save]').addEventListener('click', (e) => busy(e.currentTarget, async () => {
      const scope = form.elements.scope.value;
      const body = {
        scope: scope === 'all' ? 'all' : scope.startsWith('g:') ? 'group' : 'client',
        targetId: scope === 'all' ? null : Number(scope.slice(2)),
        action: act,
        values: ta.value,
        note: form.elements.note.value,
      };
      showFormError(form, null);
      try {
        const r = await post('/api/blocking/rules', body);
        toast(r.added === 1 ? t('Rule saved') : t('{n} rules saved', { n: r.added }));
        m.close();
        if (st.tab === 'block') load();
      } catch (err) {
        showFormError(form, err);
        if (!err.field) toast(err.message, 'error');
      }
    }));
  }

  // ------------------------------------------------------- site details
  async function siteDetails(name) {
    const by = st.sitesBy;
    const w = window_();
    const p = new URLSearchParams({ ...w, name, by });
    if (st.who.startsWith('g:')) p.set('group', st.who.slice(2));
    const [who, names] = await Promise.all([
      get(`/api/monitor/domains/clients?${p}`),
      by === 'base' ? get(`/api/monitor/domains?${params({ by: 'domain', q: name, limit: 50 })}`) : Promise.resolve({ rows: [] }),
    ]);
    const under = names.rows.filter((r) => r.base === name);
    const m = modal({
      title: name,
      sub: t('Lookups between {from} and {to}', { from: fmtDateTime(w.from), to: fmtDateTime(w.to) }),
      wide: true,
      body: html`<div class="stack" style="gap:18px">
        <section><h3 class="mon-h3">${t('Who looked it up')}</h3>
          ${who.length ? html`<div class="table-wrap"><table class="table mon-table"><thead><tr><th>${t('Client')}</th><th class="num">${t('Lookups')}</th><th>${t('First lookup')}</th><th>${t('Last lookup')}</th><th></th></tr></thead>
            <tbody>${who.map((r) => html`<tr><td>${whoCell(r.clientId, r.clientName, r.clientDeleted)}</td><td class="num">${fmtNum(r.queries)}</td>
              <td class="nowrap">${fmtDateTime(r.firstSeen)}</td><td class="nowrap">${fmtDateTime(r.lastSeen)}</td>
              <td class="nowrap">${r.clientDeleted ? '' : html`${button({ label: t('Timeline'), icon: 'clock', iconOnly: true, size: 'sm', variant: 'ghost', href: `#/monitor?tab=timeline&client=${r.clientId}` })}
                ${button({ label: t('Block for {name}', { name: r.clientName }), icon: 'ban', iconOnly: true, size: 'sm', variant: 'ghost', attrs: { 'data-block-for': r.clientId } })}`}</td></tr>`)}</tbody></table></div>`
            : html`<div class="muted">${t('Nobody in this period.')}</div>`}</section>
        ${under.length ? html`<section><h3 class="mon-h3">${t('Names under {site}', { site: name })}</h3>
          <div class="mon-names">${under.map((r) => html`<span class="mon-name-chip"><code>${r.name}</code> <span class="muted small">${fmtNum(r.queries)}</span></span>`)}</div></section>` : ''}
      </div>`,
      foot: html`${button({ label: t('Block this site…'), icon: 'ban', variant: 'danger', attrs: { 'data-block-site': true } })}
        ${button({ label: t('Close'), attrs: { 'data-close': true } })}`,
    });
    m.el.querySelector('[data-block-site]').addEventListener('click', () => { m.close(); blockDialog({ values: name }); });
    on(m.el, 'click', '[data-block-for]', (e, b) => { m.close(); blockDialog({ values: name, who: `c:${b.dataset.blockFor}` }); });
  }

  renderStatus();
  renderRange();
  refreshAll();
  const timer = setInterval(async () => {
    try { mon = await get('/api/monitor'); renderStatus(); } catch { /* signed out or offline */ }
  }, 30_000);
  return () => clearInterval(timer);
}

// ------------------------------------------------------------ settings
/** The settings dialog. Resolves with the new monitor state, or null when closed without saving. */
export function monitorSettings(mon, { turnOn = false } = {}) {
  return new Promise((resolve) => {
    const s = { ...mon.settings, ...(turnOn ? { enabled: true } : {}) };
    const status = () => {
      if (!mon.settings.enabled) return '';
      if (mon.simulated) return html`<dl class="kv"><dt>${t('Status')}</dt><dd>${t('Demo, simulated data')}</dd></dl>`;
      const dnsLine = !mon.settings.dns ? t('Off')
        : mon.dns?.listening?.length ? t('Listening on {addresses}', { addresses: mon.dns.listening.join(', ') }) : t('Not listening yet');
      const flowLine = !mon.settings.flows ? t('Off')
        : mon.flows?.error ? tServer(mon.flows.error) : mon.flows?.running ? t('Running ({n} connections so far)', { n: fmtNum(mon.flows.events || 0) }) : t('Starting…');
      return html`<dl class="kv">
        <dt>${t('DNS server')}</dt><dd>${dnsLine}</dd>
        <dt>${t('Connection log')}</dt><dd>${flowLine}</dd>
        <dt>${t('Stored')}</dt><dd>${t('{dns} site rows, {flows} traffic rows', { dns: fmtNum(mon.storage.dnsRows), flows: fmtNum(mon.storage.flowRows) })}</dd>
        ${mon.firewallError ? html`<dt>${t('Firewall')}</dt><dd style="color:var(--critical-text)">${tServer(mon.firewallError)}</dd>` : ''}
      </dl>`;
    };
    const sw = (name, label, hint = '') => html`<label class="switch"><input type="checkbox" name="${name}" ${s[name] ? 'checked' : ''}><span class="track"></span>
      <span><span>${label}</span>${hint ? html`<span class="hint">${hint}</span>` : ''}</span></label>`;
    let saved = false;
    const m = modal({
      title: t('Monitoring settings'),
      sub: t('Applies to every client except those you leave out (Edit client → Monitoring).'),
      wide: true,
      onClose: () => resolve(saved ? mon : null),
      body: html`<form class="stack mon-settings" style="gap:16px" data-form novalidate>
        ${sw('enabled', t('Monitoring on'))}
        <fieldset class="stack" style="gap:12px" data-parts>
          ${sw('dns', t('Log the sites people look up'), t('The server answers DNS for its clients and records each domain.'))}
          ${sw('flows', t('Log connections: addresses, ports and data'), t('Read from the kernel connection tracker (conntrack) when each connection closes.'))}
          <div class="field"><label for="mon-ret">${t('Keep sites and traffic for')}</label>
            <select class="select" id="mon-ret" name="retentionDays" style="max-width:220px">${[...new Set([...RETENTION, s.retentionDays])].sort((a, b) => a - b).map((d) => html`<option value="${d}" ${d === s.retentionDays ? 'selected' : ''}>${t('{n} days', { n: d })}</option>`)}</select>
            <div class="hint">${t('Older entries are deleted every hour. Connections and the activity log are kept for a year.')}</div></div>
          ${sw('notice', t('Tell people on their share page'), t('Says what is recorded and for how long. Personal data laws (Decree 13/2023, GDPR) usually require this.'))}
          <div class="field" data-notice-text><label for="mon-notice">${t('Extra text for the notice (optional)')}</label>
            <textarea class="input" id="mon-notice" name="noticeText" rows="2" maxlength="1000" placeholder="${t('e.g. Company policy: work devices only. Questions: it@example.com')}">${s.noticeText || ''}</textarea></div>
        </fieldset>
        <details class="advanced"><summary>${icon('chevronRight')}${t('DNS options')}</summary>
          <div class="stack" style="gap:12px;margin-top:12px">
            <div class="hint">${t('These also apply to blocking websites, whether monitoring is on or off.')}</div>
            ${sw('forceDns', t('Send every DNS query through this server'), t('Also catches devices set to another DNS server, like 8.8.8.8.'))}
            ${sw('blockEncryptedDns', t('Block encrypted DNS'), t('DNS over HTTPS/TLS to Google, Cloudflare, Quad9… hides lookups. Browsers fall back to normal DNS when it is blocked.'))}
          </div></details>
        ${status()}
      </form>`,
      foot: html`${button({ label: t('Cancel'), attrs: { 'data-close': true } })}
        ${button({ label: t('Save'), variant: 'primary', attrs: { 'data-save': true } })}`,
    });
    const form = m.el.querySelector('[data-form]');
    const sync = () => {
      const on = form.elements.enabled.checked;
      form.querySelector('[data-parts]').disabled = !on;
      form.querySelector('[data-notice-text]').hidden = !form.elements.notice.checked;
    };
    form.addEventListener('change', sync);
    sync();
    m.el.querySelector('[data-save]').addEventListener('click', (e) => busy(e.currentTarget, async () => {
      const f = form.elements;
      const body = {
        enabled: f.enabled.checked, dns: f.dns.checked, flows: f.flows.checked, forceDns: f.forceDns.checked,
        blockEncryptedDns: f.blockEncryptedDns.checked, notice: f.notice.checked,
        retentionDays: Number(f.retentionDays.value), noticeText: f.noticeText.value,
      };
      try {
        mon = await put('/api/monitor/settings', body);
        saved = true;
        toast(body.enabled ? t('Monitoring settings saved') : t('Monitoring is off'));
        m.close();
      } catch (err) {
        toast(err.message, 'error');
      }
    }));
  });
}
