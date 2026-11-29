// Network map: a live left-to-right tree of the VPN setup.
// Internet → server → WireGuard interfaces → clients → networks routed behind clients.

import { get } from '../api.js';
import { html, esc, icon, fmtRate, fmtBytes, timeAgo, showTooltip, hideTooltip, t, th, button } from '../ui.js';
import { interfaces, groupsData } from './client-actions.js';
import { networkTabs } from './networks.js';

const ICON_PATHS = {};
function iconSvg(name, x, y, size = 18, color = null) {
  if (!ICON_PATHS[name]) {
    const tmp = document.createElement('div');
    tmp.innerHTML = String(icon(name));
    ICON_PATHS[name] = tmp.querySelector('svg').innerHTML;
  }
  return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 24 24" class="map-icon"${color ? ` style="stroke:var(--cat-${color})"` : ""}>${ICON_PATHS[name]}</svg>`;
}

const trunc = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));

function prefsLoad() {
  try { return JSON.parse(localStorage.getItem('wgui-map') || '{}'); } catch { return {}; }
}
function prefsSave(p) {
  try { localStorage.setItem('wgui-map', JSON.stringify(p)); } catch { /* ignore */ }
}

export async function mount({ root, setHeader, app }) {
  setHeader({
    title: t('Networks'),
    description: t('How your networks and devices are wired up right now, live.'),
    actions: button({ href: '#/clients', label: t('Clients'), icon: 'clients', compact: true }),
  });

  const prefs = { iface: 'all', group: 'all', offline: true, disabled: false, ...prefsLoad() };
  let ifs = [];
  let gd = { groups: [] };
  let clients = [];
  let status = app.status;
  const tips = new Map();

  root.innerHTML = String(html`${networkTabs('map')}
    <div class="toolbar map-toolbar">
      <select class="select" data-f-iface style="width:auto;height:34px" aria-label="${t('Network')}"></select>
      <select class="select" data-f-group style="width:auto;height:34px" aria-label="${t('Group')}"></select>
      <label class="switch"><input type="checkbox" data-f-offline><span class="track"></span><span class="small text-2">${t('Offline')}</span></label>
      <label class="switch"><input type="checkbox" data-f-disabled><span class="track"></span><span class="small text-2">${t('Disabled')}</span></label>
      <span class="grow"></span>
      <div class="legend map-legend">
        <span class="key"><span class="lg-line flow"></span>${t('Traffic flowing')}</span>
        <span class="key"><span class="lg-line"></span>${t('Connected')}</span>
        <span class="key"><span class="lg-line off"></span>${t('Offline')}</span>
        <span class="key"><span class="lg-box"></span>${t('Network behind client')}</span>
      </div>
    </div>
    <div class="map-summary" data-summary></div>
    <div class="card map-card"><div class="map-scroll" data-scroll><div data-map></div></div>
      <div class="map-hint muted small">${t('Scroll sideways to see the whole map · click a node to open it')}</div></div>`);

  const $ = (s) => root.querySelector(s);
  const mapEl = $('[data-map]');

  function bindFilters() {
    const fi = $('[data-f-iface]');
    fi.innerHTML = String(html`<option value="all">${t('All networks')}</option>${ifs.map((s) => html`<option value="${s.id}">${s.iface}</option>`)}`);
    fi.value = ifs.some((s) => String(s.id) === String(prefs.iface)) ? prefs.iface : 'all';
    fi.hidden = ifs.length < 2;
    const fg = $('[data-f-group]');
    fg.innerHTML = String(html`<option value="all">${t('All groups')}</option>${gd.groups.map((g) => html`<option value="${g.id}">${g.name}</option>`)}<option value="none">${t('No group')}</option>`);
    fg.value = prefs.group === 'none' || gd.groups.some((g) => String(g.id) === String(prefs.group)) ? prefs.group : 'all';
    fg.hidden = !gd.groups.length;
    $('[data-f-offline]').checked = prefs.offline;
    $('[data-f-disabled]').checked = prefs.disabled;
  }

  root.addEventListener('change', (e) => {
    if (e.target.matches('[data-f-iface]')) prefs.iface = e.target.value;
    else if (e.target.matches('[data-f-group]')) prefs.group = e.target.value;
    else if (e.target.matches('[data-f-offline]')) prefs.offline = e.target.checked;
    else if (e.target.matches('[data-f-disabled]')) prefs.disabled = e.target.checked;
    else return;
    prefsSave(prefs);
    draw();
  });

  function visibleClients(ifaceId) {
    return clients
      .filter((c) => c.interfaceId === ifaceId)
      .filter((c) => (prefs.disabled || c.enabled))
      .filter((c) => (prefs.offline || c.online || !c.enabled))
      .filter((c) => prefs.group === 'all' || (prefs.group === 'none' ? !c.groupId : String(c.groupId) === String(prefs.group)))
      .sort((a, b) => (a.groupName || '~').localeCompare(b.groupName || '~') || (b.online - a.online) || a.name.localeCompare(b.name));
  }

  /** Phones: an indented tree reads better than a wide diagram. */
  function drawCompact() {
    const shownIfaces = ifs.filter((s) => prefs.iface === 'all' || String(s.id) === String(prefs.iface));
    const st = (id) => status.interfaces.find((i) => i.id === id) || {};
    const hosts = [...new Set(ifs.map((s) => s.host).filter(Boolean))];
    const item = (c) => {
      const state = !c.enabled ? 'disabled' : c.online ? 'online' : 'offline';
      return html`<li class="tree-item ${state}"><a href="#/clients/${c.id}">
        <span class="dot ${c.online ? 'online' : c.enabled ? '' : 'critical'}"></span>
        ${c.groupColor ? html`<span class="gdot" style="background:var(--cat-${c.groupColor})" title="${c.groupName}"></span>` : ''}
        <span class="grow"><strong>${c.name}</strong><span class="muted small">${c.address.split('/')[0]}${c.online ? ` · ↓${fmtRate(c.downRate)} ↑${fmtRate(c.upRate)}` : !c.enabled ? ` · ${t('disabled')}` : ` · ${t('offline')}`}</span></span></a>
        ${c.routedIps ? html`<ul>${c.routedIps.split(',').map((n) => html`<li class="tree-site">${icon('globe')}<code>${n.trim()}</code></li>`)}</ul>` : ''}</li>`;
    };
    mapEl.innerHTML = String(html`<div class="tree">
      <div class="tree-root">${icon('cloud')}<strong>Internet</strong><span class="muted small">→</span>${icon('server')}<strong>${status.system.hostname}</strong>
        <span class="muted small">${hosts.join(', ')}</span></div>
      <ul>${shownIfaces.map((s) => {
        const list = visibleClients(s.id);
        return html`<li class="tree-iface"><a href="#/networks/${s.id}"><span class="dot ${st(s.id).up ? 'online' : 'critical'}"></span>
          <strong>${s.iface}</strong><span class="muted small">${s.network} · :${s.port} · ${t('{n}/{total} online', { n: st(s.id).online ?? 0, total: st(s.id).clients ?? 0 })}</span></a>
          ${list.length ? html`<ul>${list.map(item)}</ul>` : html`<div class="muted small tree-empty">${t('No clients match')}</div>`}</li>`;
      })}</ul></div>`);
  }

  function draw() {
    if (!status) return;
    tips.clear();
    if ((mapEl.parentElement.clientWidth || 1000) < 640) {
      drawCompact();
      renderSummary();
      return;
    }
    const shownIfaces = ifs.filter((s) => prefs.iface === 'all' || String(s.id) === String(prefs.iface));
    const st = (id) => status.interfaces.find((i) => i.id === id) || {};
    const groups = shownIfaces.map((s) => ({ s, list: visibleClients(s.id) }));
    const anySites = groups.some((g) => g.list.some((c) => c.routedIps));

    // Column geometry
    const W = { net: 120, srv: 168, ifc: 158, cli: 236, site: 168 };
    const H = { node: 50, row: 60, groupGap: 26 };
    const cols = anySites ? 5 : 4;
    const baseWidth = W.net + W.srv + W.ifc + W.cli + (anySites ? W.site : 0) + 32;
    const avail = Math.max(baseWidth + (cols - 1) * 40, (mapEl.parentElement.clientWidth || 1100) - 2);
    const gap = Math.max(40, Math.min(140, (avail - baseWidth) / (cols - 1)));
    const X = { net: 16 };
    X.srv = X.net + W.net + gap;
    X.ifc = X.srv + W.srv + gap;
    X.cli = X.ifc + W.ifc + gap;
    X.site = X.cli + W.cli + gap;
    const width = (anySites ? X.site + W.site : X.cli + W.cli) + 16;

    // Rows: each client gets a row; sites may need more height
    let y = 24;
    const layout = groups.map(({ s, list }) => {
      const top = y;
      const rows = list.map((c) => {
        const nets = c.routedIps ? c.routedIps.split(',').map((x) => x.trim()) : [];
        const h = Math.max(H.row, nets.length ? 28 + nets.length * 18 + 14 : H.row);
        const row = { c, nets, y: y + (h - H.node) / 2, h };
        y += h;
        return row;
      });
      if (!list.length) y += H.row;
      const bottom = y;
      y += H.groupGap;
      return { s, rows, cy: (top + bottom) / 2 - H.node / 2, empty: !list.length, top, bottom };
    });
    const height = Math.max(y, 220);
    const serverY = layout.length ? (layout[0].cy + layout[layout.length - 1].cy) / 2 : height / 2 - H.node / 2;

    const link = (x1, y1, x2, y2, cls, width = 1.5) => {
      const mx = (x1 + x2) / 2;
      return `<path class="map-link ${cls}" stroke-width="${width}" d="M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}"/>`;
    };
    const node = ({ x, y: ny, w, h = H.node, cls = '', title, sub, ic, href = null, tip = null, stripe = null, dot = null }) => {
      const key = tip ? `t${tips.size}` : null;
      if (tip) tips.set(key, tip);
      const inner = `
        <rect class="map-node-bg" width="${w}" height="${h}" rx="11"/>
        ${iconSvg(ic, 12, h / 2 - 9, 18, stripe)}
        <text class="map-title" x="38" y="${h / 2 - 3}">${esc(trunc(title, Math.floor((w - (dot ? 62 : 48)) / 7.2)))}</text>
        <text class="map-sub" x="38" y="${h / 2 + 13}">${esc(trunc(sub, Math.floor((w - 46) / 6.1)))}</text>
        ${dot ? `<circle class="map-dot ${dot}" cx="${w - 14}" cy="14" r="4.5"/>` : ''}`;
      const g = `<g class="map-node ${cls}" transform="translate(${x},${ny})" ${key ? `data-tip="${key}"` : ''}>${inner}</g>`;
      return href ? `<a href="${esc(href)}" class="map-a" aria-label="${esc(title)}">${g}</a>` : g;
    };

    let links = '';
    let nodes = '';
    const sys = status.system;
    const totalDown = clients.reduce((a, c) => a + (c.downRate || 0), 0);
    const totalUp = clients.reduce((a, c) => a + (c.upRate || 0), 0);

    // Internet + server
    const wan = [...new Set(ifs.map((s) => s.wanIface).filter(Boolean))].join(', ') || 'eth0';
    nodes += node({ x: X.net, y: serverY, w: W.net, title: 'Internet', sub: t('NAT via {iface}', { iface: wan }), ic: 'cloud', cls: 'kind-net',
      tip: html`<div class="tt-title">Internet</div><div class="tt-row">${t('Outgoing interface')}<span class="v">${wan}</span></div><div class="tt-row">${t('VPN traffic now')}<span class="v">↓ ${fmtRate(totalDown)} ↑ ${fmtRate(totalUp)}</span></div>` });
    links += link(X.net + W.net, serverY + H.node / 2, X.srv, serverY + H.node / 2, totalDown + totalUp > 1024 ? 'flow' : 'on', 2.5);
    const hosts = [...new Set(ifs.map((s) => s.host).filter(Boolean))];
    nodes += node({ x: X.srv, y: serverY, w: W.srv, title: sys.hostname, sub: hosts.length ? hosts.join(', ') : t('endpoint not set'), ic: 'server', cls: 'kind-srv', href: '#/networks',
      tip: html`<div class="tt-title">${sys.hostname}</div><div class="tt-row">${t('Public address')}<span class="v">${hosts.join(', ') || t('Not set')}</span></div>
        <div class="tt-row">${t('Interfaces')}<span class="v">${ifs.length}</span></div><div class="tt-row">${t('Clients online')}<span class="v">${status.clients.online}/${status.clients.enabled}</span></div>` });

    let siteCount = 0;
    for (const L of layout) {
      const s = L.s;
      const ist = st(s.id);
      const ifaceOnline = L.rows.some((r) => r.c.online);
      links += link(X.srv + W.srv, serverY + H.node / 2, X.ifc, L.cy + H.node / 2, ist.up ? (ifaceOnline ? 'on' : 'idle') : 'off', 2);
      nodes += node({ x: X.ifc, y: L.cy, w: W.ifc, title: `${s.iface}  :${s.port}`, sub: `${s.network}${s.network6 ? ' + IPv6' : ''}`, ic: 'shield',
        cls: `kind-ifc ${ist.up ? '' : 'down'}`, dot: ist.up ? 'online' : 'critical', href: `#/networks/${s.id}`,
        tip: html`<div class="tt-title">${s.iface} (${ist.up ? t('running') : t('down')})</div>
          <div class="tt-row">${t('Port')}<span class="v">${s.port}/udp</span></div><div class="tt-row">${t('Subnet')}<span class="v">${s.network}</span></div>
          ${s.network6 ? html`<div class="tt-row">IPv6<span class="v">${s.network6}</span></div>` : ''}
          <div class="tt-row">${t('Clients online')}<span class="v">${ist.online ?? 0}/${ist.clients ?? 0}</span></div>` });
      if (L.empty) {
        nodes += `<text class="map-empty" x="${X.cli}" y="${L.cy + H.node / 2 + 4}">${esc(clients.some((c) => c.interfaceId === s.id) ? t('No clients match the filters') : t('No clients on this interface yet'))}</text>`;
      }
      for (const r of L.rows) {
        const c = r.c;
        const moving = c.online && c.downRate + c.upRate > 1024;
        const state = !c.enabled ? 'disabled' : c.online ? (moving ? 'flow' : 'on') : 'off';
        const w = c.online ? Math.min(4, 1.5 + Math.log10(1 + (c.downRate + c.upRate) / 10240)) : 1.5;
        links += link(X.ifc + W.ifc, L.cy + H.node / 2, X.cli, r.y + H.node / 2, state, w);
        const sub = !c.enabled
          ? `${t('disabled')} · ${c.address.split('/')[0]}`
          : c.online
            ? `${c.address.split('/')[0]} · ↓${fmtRate(c.downRate)} ↑${fmtRate(c.upRate)}`
            : `${c.address.split('/')[0]} · ${c.lastHandshake ? t('seen {time}', { time: timeAgo(c.lastHandshake) }) : t('never connected')}`;
        nodes += node({
          x: X.cli, y: r.y, w: W.cli, title: c.name, sub, ic: c.routedIps ? 'router' : (c.groupKind === 'machines' ? 'server' : 'laptop'),
          cls: `kind-cli ${state}`, stripe: c.groupColor, dot: c.online ? 'online' : c.enabled ? '' : 'critical', href: `#/clients/${c.id}`,
          tip: html`<div class="tt-title">${c.name}</div>
            ${c.groupName ? html`<div class="tt-row"><span class="swatch" style="background:var(--cat-${c.groupColor})"></span>${c.groupName}</div>` : ''}
            <div class="tt-row">${t('VPN address')}<span class="v">${c.address.split('/')[0]}</span></div>
            <div class="tt-row">${t('Status')}<span class="v">${!c.enabled ? t('Disabled') : c.online ? t('Online') : t('Offline')}</span></div>
            ${c.endpoint ? html`<div class="tt-row">${t('From')}<span class="v">${c.endpoint.replace(/:\d+$/, '')}</span></div>` : ''}
            ${c.online ? html`<div class="tt-row"><span class="swatch sw-down"></span>${t('Download')}<span class="v">${fmtRate(c.downRate)}</span></div>
              <div class="tt-row"><span class="swatch sw-up"></span>${t('Upload')}<span class="v">${fmtRate(c.upRate)}</span></div>` : ''}
            <div class="tt-row total">${t('Total transfer')}<span class="v">${fmtBytes(c.totalDown + c.totalUp)}</span></div>`,
        });
        if (r.nets.length) {
          siteCount += r.nets.length;
          const h = 28 + r.nets.length * 18;
          const sy = r.y + H.node / 2 - h / 2;
          links += link(X.cli + W.cli, r.y + H.node / 2, X.site, sy + h / 2, state === 'disabled' ? 'disabled' : c.online ? 'on' : 'off', 1.5);
          nodes += `<g class="map-node kind-site" transform="translate(${X.site},${sy})">
            <rect class="map-node-bg" width="${W.site}" height="${h}" rx="10"/>
            ${iconSvg('globe', 10, 9, 15)}<text class="map-sub" x="31" y="21">${esc(t('LAN behind {name}', { name: trunc(c.name, 12) }))}</text>
            ${r.nets.map((n, i) => `<text class="map-title mono" x="12" y="${40 + i * 18}">${esc(n)}</text>`).join('')}</g>`;
        }
      }
    }

    mapEl.innerHTML = `<svg class="netmap" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img"
      aria-label="${esc(t('Network map: {interfaces} interfaces, {clients} clients, {online} online', { interfaces: ifs.length, clients: clients.length, online: status.clients.online }))}">
      <g class="links">${links}</g><g class="nodes">${nodes}</g></svg>`;

    renderSummary(siteCount);
  }

  function renderSummary(siteCount = null) {
    if (siteCount === null) siteCount = clients.reduce((a, c) => a + (c.routedIps ? c.routedIps.split(',').length : 0), 0);
    const totalDown = clients.reduce((a, c) => a + (c.downRate || 0), 0);
    const totalUp = clients.reduce((a, c) => a + (c.upRate || 0), 0);
    const onlineN = clients.filter((c) => c.online).length;
    $('[data-summary]').innerHTML = String(html`
      <span class="pill">${icon('shield')}${th(ifs.length === 1 ? '{n} interface' : '{n} interfaces', { n: html`<strong>${ifs.length}</strong>` })}</span>
      <span class="pill">${icon('clients')}${th('{n} clients', { n: html`<strong>${clients.length}</strong>` })}</span>
      <span class="pill"><span class="dot online"></span>${th('{n} online', { n: html`<strong>${onlineN}</strong>` })}</span>
      <span class="pill">${icon('globe')}${th(siteCount === 1 ? '{n} site network' : '{n} site networks', { n: html`<strong>${siteCount}</strong>` })}</span>
      <span class="pill">${icon('zap')}<span class="key"><span class="swatch sw-down"></span>${fmtRate(totalDown)}</span><span class="key"><span class="swatch sw-up"></span>${fmtRate(totalUp)}</span></span>`);
  }

  // Tooltips on hover and keyboard focus
  const tipFor = (el) => tips.get(el?.closest('[data-tip]')?.dataset.tip);
  mapEl.addEventListener('pointermove', (e) => {
    const t = tipFor(e.target);
    if (t) showTooltip(t, e.clientX, e.clientY); else hideTooltip();
  });
  mapEl.addEventListener('pointerleave', hideTooltip);
  mapEl.addEventListener('focusin', (e) => {
    const t = tipFor(e.target.querySelector?.('[data-tip]') || e.target);
    if (!t) return;
    const r = e.target.getBoundingClientRect();
    showTooltip(t, r.right, r.top);
  });
  mapEl.addEventListener('focusout', hideTooltip);

  async function loadAll() {
    [ifs, gd, clients] = await Promise.all([interfaces(true), groupsData(true), get('/api/clients')]);
    status = app.status || await app.refreshStatus();
    bindFilters();
    draw();
  }

  async function refreshLive() {
    try {
      const live = await get('/api/live');
      const byId = new Map(live.clients.map((x) => [x.id, x]));
      for (const c of clients) Object.assign(c, byId.get(c.id) || {});
      status = app.status;
      draw();
    } catch { /* transient */ }
  }

  await loadAll();
  const t1 = setInterval(() => { if (!document.hidden) refreshLive(); }, 4000);
  const t2 = setInterval(() => { if (!document.hidden) loadAll().catch(() => {}); }, 30000);
  // Redraw when the available width changes (window resize, scrollbar appearing…)
  let lastWidth = 0;
  const ro = new ResizeObserver(() => {
    const w = mapEl.parentElement.clientWidth;
    if (Math.abs(w - lastWidth) > 4) { lastWidth = w; draw(); }
  });
  ro.observe(mapEl.parentElement);
  const onChanged = () => loadAll();
  window.addEventListener('app:changed', onChanged);
  return () => {
    clearInterval(t1);
    clearInterval(t2);
    hideTooltip();
    ro.disconnect();
    window.removeEventListener('app:changed', onChanged);
  };
}

