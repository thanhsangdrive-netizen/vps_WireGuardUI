import { get, post } from '../api.js';
import {
  html, icon, on, toast, toastResult, modal, formData, showFormError, confirmDialog, fmtBytes, fmtRate, t, th, tServer, button, chip,
} from '../ui.js';
import { interfaces, invalidateInterfaces, openClientForm } from './client-actions.js';

/** Tabs shared by the Networks list and the Map. */
export function networkTabs(active, { count = null } = {}) {
  const tab = (key, href, ic, label, extra = '') => html`<a href="${href}" class="${active === key ? 'active' : ''}" ${active === key ? html`aria-current="page"` : ''}>${icon(ic)}${label}${extra}</a>`;
  return html`<nav class="page-tabs" aria-label="${t('Networks sections')}">
    ${tab('list', '#/networks', 'server', t('Networks'), count !== null ? html` <span class="count">${count}</span>` : '')}
    ${tab('map', '#/networks/map', 'network', t('Map'))}
  </nav>`;
}

const splitList = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);

/** "Full tunnel" when clients send everything through the VPN, otherwise "Split tunnel". */
export function tunnelMode(allowedIps) {
  const a = splitList(allowedIps);
  return a.includes('0.0.0.0/0') || a.includes('::/0') ? t('Full tunnel') : t('Split tunnel');
}

/** Per-network numbers from the client list. */
export function networkStats(id, clients) {
  const mine = clients.filter((c) => c.interfaceId === id);
  return {
    total: mine.length,
    online: mine.filter((c) => c.online).length,
    enabled: mine.filter((c) => c.enabled).length,
    down: mine.reduce((a, c) => a + c.totalDown, 0),
    up: mine.reduce((a, c) => a + c.totalUp, 0),
    downRate: mine.reduce((a, c) => a + (c.downRate || 0), 0),
    upRate: mine.reduce((a, c) => a + (c.upRate || 0), 0),
  };
}

export const statusOf = (app, id) => (app.status?.interfaces || []).find((i) => i.id === id) || { up: false };

export async function mount({ root, setHeader, app, query }) {
  setHeader({
    title: t('Networks'),
    description: t('Each network is a separate WireGuard interface with its own port, subnet, keys and clients.'),
    actions: html`${button({ label: t('Import config'), icon: 'upload', compact: true, attrs: { 'data-import': true } })}
      ${button({ label: t('Add network'), icon: 'plus', variant: 'primary', compact: true, attrs: { 'data-add': true } })}`,
  });

  let list = [];
  let clients = [];

  async function load() {
    [list, clients] = await Promise.all([interfaces(true), get('/api/clients')]);
    render();
  }

  function card(s) {
    const st = statusOf(app, s.id);
    const n = networkStats(s.id, clients);
    const running = st.up;
    return html`<article class="card net-card">
      <div class="net-head">
        <span class="net-icon ${running ? '' : 'down'}">${icon('server')}</span>
        <div class="grow" style="min-width:0">
          <h2><a href="#/networks/${s.id}" class="net-link">${s.iface}</a></h2>
          <div class="muted small mono ellipsis">${s.network}${s.network6 ? ` · ${s.network6}` : ''}</div>
        </div>
        <span class="status ${running ? 'online' : 'critical'}"><span class="dot ${running ? 'online' : 'critical'}"></span>${running ? t('Running') : t('Down')}</span>
      </div>
      <dl class="net-facts">
        <div><dt>${t('Clients')}</dt><dd>${th('{online} online {ofTotal}', { online: html`<strong>${n.online}</strong>`, ofTotal: html`<span class="muted">${t('of {total}', { total: n.total })}</span>` })}</dd></div>
        <div><dt>${t('Right now')}</dt><dd class="net-rates"><span class="r"><span class="swatch sw-down"></span>${fmtRate(n.downRate)}</span> <span class="r"><span class="swatch sw-up"></span>${fmtRate(n.upRate)}</span></dd></div>
        <div><dt>${t('All-time traffic')}</dt><dd>${fmtBytes(n.down + n.up)}</dd></div>
        <div class="net-endpoint"><dt>${t('Endpoint')}</dt><dd class="mono">${s.host ? html`${s.host}<wbr><span class="muted">:${s.port}</span>` : html`<span style="color:var(--warning-text)">${t('Not set')}</span> <span class="muted">· :${s.port}</span>`}</dd></div>
      </dl>
      <div class="net-tags">
        <span class="tag">${tunnelMode(s.allowedIps)}</span>
        ${s.dns ? html`<span class="tag">DNS ${splitList(s.dns)[0]}</span>` : ''}
        ${list.length > 1 ? html`<span class="tag">${s.crossInterface ? t('Can reach other networks') : t('Isolated from other networks')}</span>` : ''}
        ${s.clientIsolation ? html`<span class="tag">${t('Clients isolated')}</span>` : ''}
      </div>
      <div class="net-foot">
        ${button({ href: `#/clients?iface=${s.id}`, label: t('Clients'), icon: 'clients', size: 'sm' })}
        ${button({ label: t('New client'), icon: 'plus', size: 'sm', attrs: { 'data-new-client': s.id } })}
        <span class="grow"></span>
        ${button({ href: `#/networks/${s.id}?tab=settings`, label: t('Settings'), icon: 'settings', variant: 'ghost', size: 'sm', compact: true, attrs: { 'aria-label': t('Settings of {name}', { name: s.iface }) } })}
      </div>
    </article>`;
  }

  function render() {
    root.innerHTML = String(html`
      ${networkTabs('list', { count: list.length })}
      <div class="net-grid">
        ${list.map(card)}
        <button type="button" class="net-add" data-add>
          <span class="net-icon">${icon('plus')}</span>
          <strong>${t('Add network')}</strong>
          <span class="muted small">${t('Its own subnet, port and keys')}</span>
        </button>
      </div>
      ${list.length < 2 ? html`<section class="card"><div class="card-body row" style="gap:14px;align-items:flex-start">
          <span class="net-icon">${icon('info')}</span>
          <div class="stack small text-2" style="gap:6px">
            <strong style="color:var(--text);font-size:14px">${t('When to add another network')}</strong>
            <div>${t('Keep groups of devices apart (staff and guests, or servers and laptops), each with its own subnet and firewall rules.')}</div>
            <div>${t('Link offices or a home LAN (site-to-site) on a separate port. Networks cannot reach each other unless you allow it.')}</div>
          </div></div></section>` : ''}`);
  }

  on(root, 'click', '[data-new-client]', (e, b) => openClientForm(null, { interfaceId: Number(b.dataset.newClient), onSaved: () => { app.changed(); load(); } }));
  on(root, 'click', '[data-add]', () => openAddNetwork(list, { onCreated: (s) => { location.hash = `#/networks/${s.id}`; } }));
  document.querySelector('[data-actions] [data-add]')?.addEventListener('click', () => openAddNetwork(list, { onCreated: (s) => { location.hash = `#/networks/${s.id}`; } }));
  document.querySelector('[data-actions] [data-import]')?.addEventListener('click', () => pickAndImport(list, { onDone: load }));

  await load();
  // Deep links from the command palette (not once the user has moved on to another page)
  const stillHere = /^#\/networks(\?|$)/.test(location.hash);
  if (stillHere && query.add === '1') {
    history.replaceState(null, '', '#/networks');
    openAddNetwork(list, { onCreated: (s) => { location.hash = `#/networks/${s.id}`; } });
  } else if (stillHere && query.import === '1') {
    history.replaceState(null, '', '#/networks');
    pickAndImport(list, { onDone: load });
  }

  const timer = setInterval(() => { if (!document.hidden) get('/api/clients').then((c) => { clients = c; render(); }).catch(() => {}); }, 10000);
  const onChanged = () => load().catch(() => {});
  window.addEventListener('app:changed', onChanged);
  return () => {
    clearInterval(timer);
    window.removeEventListener('app:changed', onChanged);
  };
}

/** With one network import straight into it; with several, ask which one first. */
function pickAndImport(list, { onDone }) {
  if (list.length === 1) return openImport(list[0], { onDone });
  const m = modal({
    title: t('Import into which network?'),
    sub: t('Peers from the pasted config are added as clients of the network you pick.'),
    body: html`<div class="list">${list.map((s) => html`<button type="button" class="list-item pick-item" data-pick="${s.id}">
        <span class="net-icon">${icon('server')}</span>
        <div class="grow"><div style="font-weight:600">${s.iface}</div><div class="meta mono">${s.network} · ${t('port {port}', { port: s.port })} · ${t('{n} clients', { n: s.clients })}</div></div>
        ${icon('chevronRight')}</button>`)}</div>`,
  });
  on(m.el, 'click', '[data-pick]', (e, b) => {
    m.close();
    openImport(list.find((s) => s.id === Number(b.dataset.pick)), { onDone });
  });
}

function suggestion(list) {
  const names = new Set(list.map((x) => x.iface));
  let n = 1;
  while (names.has(`wg${n}`)) n++;
  const ports = new Set(list.map((x) => x.port));
  let port = Math.max(...list.map((x) => x.port)) + 10;
  while (ports.has(port)) port++;
  const used = new Set(list.map((x) => x.address.split('.').slice(0, 2).join('.')));
  let octet = 8;
  while (used.has(`10.${octet}`) && octet < 250) octet++;
  return { name: `wg${n}`, port, address: `10.${octet}.0.1/24` };
}

export function openAddNetwork(list, { onCreated } = {}) {
  const sug = suggestion(list);
  const first = list[0] || {};
  const m = modal({
    title: t('Add a network'),
    sub: t('A separate VPN with its own port, subnet and keys, for another team, a site-to-site link or guests. Existing networks restart briefly to update their firewall rules.'),
    body: html`<form id="iface-form" class="form-grid" novalidate>
        <div class="form-error span-2" hidden></div>
        <div class="field"><label for="i-name">${t('Interface name')}</label><input class="input mono" id="i-name" name="name" value="${sug.name}" autofocus>
          <div class="hint">${t("Shown as the network's name, e.g. wg1.")}</div></div>
        <div class="field"><label for="i-port">${t('Listen port (UDP)')}</label><input class="input" id="i-port" name="port" type="number" value="${sug.port}"></div>
        <div class="field span-2"><label for="i-addr">${t('VPN subnet (IPv4)')}</label><input class="input mono" id="i-addr" name="address" value="${sug.address}">
          <div class="hint">${t('Must not overlap other networks or your LANs.')}</div></div>
        <div class="field span-2"><label for="i-host">${t('Public address (endpoint)')}</label><input class="input mono" id="i-host" name="host" value="${first.host || ''}"></div>
        <div class="field span-2"><label for="i-allowed">${t('Default allowed IPs for clients')}</label>
          <input class="input mono" id="i-allowed" name="allowedIps" value="0.0.0.0/0, ::/0">
          <div class="chips">${chip({ label: t('All traffic'), attrs: { 'data-allowed': '0.0.0.0/0, ::/0' } })}
            ${chip({ label: t('VPN subnet only'), attrs: { 'data-allowed': 'vpn' } })}</div></div>
      </form>`,
    foot: html`${button({ label: t('Cancel'), attrs: { 'data-close': true } })}${button({ label: t('Create network'), icon: 'plus', variant: 'primary', type: 'submit', attrs: { form: 'iface-form' } })}`,
  });
  const form = m.el.querySelector('form');
  on(form, 'click', '[data-allowed]', (e, b) => {
    form.allowedIps.value = b.dataset.allowed === 'vpn'
      ? form.address.value.replace(/\.\d+\/(\d+)$/, '.0/$1')
      : b.dataset.allowed;
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = m.el.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const d = formData(form);
      const res = await post('/api/interfaces', { ...d, port: Number(d.port) });
      m.close();
      toastResult(res, t('{name} created. Open {port}/udp in your cloud firewall', { name: res.settings.iface, port: res.settings.port }));
      invalidateInterfaces();
      onCreated?.(res.settings);
    } catch (err) {
      showFormError(form, err);
      btn.disabled = false;
    }
  });
}

export function openImport(s, { onDone } = {}) {
  const m = modal({
    title: t('Import into {name}', { name: s.iface }),
    sub: t('Bring peers over from an existing WireGuard server config (wg0.conf from another script or server).'),
    wide: true,
    body: html`<form id="import-form" class="stack" style="gap:14px" novalidate>
        <div class="form-error" hidden></div>
        <div class="field"><label for="imp-text">${t('Server config')}</label>
          <textarea class="textarea mono" id="imp-text" name="text" rows="12" placeholder="[Interface]&#10;PrivateKey = …&#10;Address = 10.66.66.1/24&#10;ListenPort = 51820&#10;&#10;### Client alice&#10;[Peer]&#10;PublicKey = …&#10;AllowedIPs = 10.66.66.2/32" spellcheck="false"></textarea>
          <div class="row">${button({ label: t('Load file…'), icon: 'upload', variant: 'ghost', size: 'sm', attrs: { 'data-load-file': true } })}<input type="file" accept=".conf,text/plain" data-file hidden>
            <span class="hint">${th('Comments above each [Peer] (e.g. {example}) become client names.', { example: html`<code>### Client alice</code>` })}</span></div></div>
        <label class="switch"><input type="checkbox" name="replaceServer" checked><span class="track"></span>
          <span>${th("Take over this config's server key, port and subnet {note}", { note: html`<span class="muted">${t('(devices keep working without any change)')}</span>` })}</span></label>
        <div class="banner info">${icon('info')}<div class="grow small">${th('Imported peers keep their own private keys, so they appear as {ownKey} clients: no QR codes, but they connect exactly as before. Use {generate} later if you want QR codes for them.', { ownKey: html`<strong>${t('Own key')}</strong>`, generate: html`<em>${t('Generate keys on server')}</em>` })}</div></div>
        <div data-result></div>
      </form>`,
    foot: html`${button({ label: t('Close'), attrs: { 'data-close': true } })}${button({ label: t('Import'), icon: 'upload', variant: 'primary', type: 'submit', attrs: { form: 'import-form' } })}`,
  });
  const form = m.el.querySelector('form');
  form.querySelector('[data-load-file]').addEventListener('click', () => form.querySelector('[data-file]').click());
  form.querySelector('[data-file]').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (f) form.text.value = await f.text();
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = formData(form);
    if (d.replaceServer) {
      const ok = await confirmDialog({
        title: t('Replace the server key and addresses of {name}?', { name: s.iface }),
        message: t('{name} takes over the key, port and subnet from the pasted config. Clients already on {name} ({n}) will need new configs.', { name: s.iface, n: s.clients }),
        confirmLabel: t('Import and take over'),
        danger: s.clients > 0,
      });
      if (!ok) return;
    }
    const btn = m.el.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const res = await post(`/api/interfaces/${s.id}/import`, { text: d.text, replaceServer: d.replaceServer });
      const one = res.imported === 1;
      const summary = res.serverReplaced
        ? (one ? t('Imported {n} client and the server key/addresses.', { n: res.imported }) : t('Imported {n} clients and the server key/addresses.', { n: res.imported }))
        : (one ? t('Imported {n} client.', { n: res.imported }) : t('Imported {n} clients.', { n: res.imported }));
      form.querySelector('[data-result]').innerHTML = String(html`<div class="import-result">
        <div class="status online"><span class="dot online"></span>${summary}</div>
        ${res.skipped.map((x) => html`<div class="muted">${t('Skipped “{name}”: {reason}', { name: x.name, reason: tServer(x.reason) })}</div>`)}
        ${res.warning ? html`<div class="status warning">${tServer(res.warning)}</div>` : ''}
      </div>`);
      btn.hidden = true;
      invalidateInterfaces();
      toast(one
        ? t('Imported {n} client into {name}', { n: res.imported, name: s.iface })
        : t('Imported {n} clients into {name}', { n: res.imported, name: s.iface }));
      onDone?.();
    } catch (err) {
      showFormError(form, err);
      btn.disabled = false;
    }
  });
}
