// One WireGuard network (interface): overview, its clients, and its settings.

import { get, post, put, del } from '../api.js';
import {
  html, icon, on, toast, toastResult, confirmDialog, modal, formData, showFormError, copyable, busy,
  fmtBytes, fmtRate, timeAgo, showMenu, t, th, tServer, button, chip,
} from '../ui.js';
import { interfaces, invalidateInterfaces, openClientForm, statusHtml, groupChip } from './client-actions.js';
import { avatar, statTile } from './common.js';
import { openImport, networkStats, statusOf, tunnelMode } from './networks.js';

const CLIENT_LIMIT = 12;

export async function mount({ root, setHeader, app, params, query }) {
  const id = Number(params.id);
  const tab = query.tab === 'settings' ? 'settings' : 'overview';
  let list = await interfaces(true);
  let s = list.find((x) => x.id === id);
  let clients = [];
  let dirty = false;
  app.isDirty = () => dirty;

  if (!s) {
    setHeader({ title: t('Network not found'), crumbs: html`<a href="#/networks">${t('Networks')}</a> /` });
    root.innerHTML = String(html`<div class="card"><div class="empty">${icon('server')}<h3>${t('This network no longer exists')}</h3>
      <div>${t('It may have been deleted.')}</div><div style="margin-top:12px">${button({ href: '#/networks', label: t('Back to networks') })}</div></div></div>`);
    return () => { app.isDirty = null; };
  }

  // ------------------------------------------------------------ header
  function header() {
    const st = statusOf(app, s.id);
    setHeader({
      title: s.iface,
      crumbs: html`<a href="#/networks">${t('Networks')}</a> /`,
      description: `${s.network}${s.network6 ? ` · ${s.network6}` : ''} · ${t('UDP port {port}', { port: s.port })} · ${st.up ? t('running') : t('down')}`,
      actions: html`${button({ label: t('New client'), icon: 'plus', variant: 'primary', compact: true, attrs: { 'data-a': 'new-client' } })}
        ${button({ label: t('Restart'), icon: 'refresh', compact: true, attrs: { 'data-a': 'restart' } })}
        <span>${button({ label: t('More actions for {name}', { name: s.iface }), icon: 'more', iconOnly: true, attrs: { 'data-a': 'more' } })}</span>`,
    });
  }
  header();
  const actions = document.querySelector('[data-actions]');
  on(actions, 'click', '[data-a]', (e, b) => {
    const a = b.dataset.a;
    if (a === 'new-client') openClientForm(null, { interfaceId: s.id, onSaved: () => { app.changed(); reload(); } });
    else if (a === 'restart') restart(b);
    else if (a === 'more') {
      showMenu(b, [
        { label: t('View server config'), icon: 'file', onClick: viewConfig },
        { label: t('Import config…'), icon: 'upload', onClick: () => openImport(s, { onDone: reload }) },
        { label: t('Settings'), icon: 'settings', onClick: () => { location.hash = `#/networks/${s.id}?tab=settings`; } },
        'sep',
        { label: t('Rotate server key…'), icon: 'key', danger: true, onClick: rotate },
        ...(list.length > 1 ? [{ label: t('Delete {name}…', { name: s.iface }), icon: 'trash', danger: true, onClick: remove }] : []),
      ]);
    }
  });

  const tabs = () => html`<nav class="page-tabs" aria-label="${t('{name} sections', { name: s.iface })}">
    <a href="#/networks/${s.id}" class="${tab === 'overview' ? 'active' : ''}" ${tab === 'overview' ? html`aria-current="page"` : ''}>${icon('dashboard')}${t('Overview')}</a>
    <a href="#/networks/${s.id}?tab=settings" class="${tab === 'settings' ? 'active' : ''}" ${tab === 'settings' ? html`aria-current="page"` : ''}>${icon('settings')}${t('Settings')}</a>
  </nav>`;

  // ------------------------------------------------------------ overview
  function overview() {
    const st = statusOf(app, s.id);
    const n = networkStats(s.id, clients);
    const mine = clients.filter((c) => c.interfaceId === s.id)
      .sort((a, b) => (b.online - a.online) || ((b.downRate + b.upRate) - (a.downRate + a.upRate)) || (b.lastHandshake || 0) - (a.lastHandshake || 0));
    const shown = mine.slice(0, CLIENT_LIMIT);
    const endpoint = s.host ? `${s.host}:${s.port}` : '';
    return html`${tabs()}
      <div class="grid cols-4">
        ${statTile({ label: t('Status'), iconName: 'server', value: st.up ? t('Running') : t('Down'), sub: st.lastError ? tServer(st.lastError) : st.lastAppliedAt ? t('Applied {time}', { time: timeAgo(st.lastAppliedAt) }) : '' })}
        ${statTile({ label: t('Clients online'), iconName: 'clients', value: n.online, unit: t('of {total}', { total: n.total }), sub: t('{n} enabled', { n: n.enabled }) })}
        ${statTile({ label: t('Right now'), iconName: 'zap', value: fmtRate(n.downRate + n.upRate), sub: html`<span class="r"><span class="swatch sw-down"></span>${fmtRate(n.downRate)}</span><span class="r"><span class="swatch sw-up"></span>${fmtRate(n.upRate)}</span>` })}
        ${statTile({ label: t('All-time traffic'), iconName: 'analytics', value: fmtBytes(n.down + n.up), sub: html`<span class="r"><span class="swatch sw-down"></span>${fmtBytes(n.down)}</span><span class="r"><span class="swatch sw-up"></span>${fmtBytes(n.up)}</span>` })}
      </div>
      <div class="grid main-side">
        <section class="card">
          <div class="card-head"><h2>${t('Clients on {name}', { name: s.iface })}</h2><span class="sub">${t('{n} total', { n: n.total })}</span><span class="spacer"></span>
            ${n.total ? html`<a class="small" href="#/clients?iface=${s.id}">${t('View all in Clients')}</a>` : ''}</div>
          ${shown.length ? html`<div class="list">${shown.map((c) => html`<a class="list-item" href="#/clients/${c.id}" style="color:inherit;text-decoration:none">
              ${avatar(c)}
              <div class="grow" style="min-width:0"><div class="ellipsis" style="font-weight:600">${c.name}</div>
                <div class="meta net-client-meta"><span class="mono ellipsis">${c.address.split('/')[0]}${c.routedIps ? ` · ${t('routes {ips}', { ips: c.routedIps })}` : ''}</span>${c.groupName ? groupChip(c.groupName, c.groupColor, { small: true }) : ''}</div></div>
              <div class="net-client-side">${statusHtml(c)}
                ${c.online ? html`<div class="rates"><span class="r"><span class="swatch sw-down"></span>${fmtRate(c.downRate)}</span><span class="r"><span class="swatch sw-up"></span>${fmtRate(c.upRate)}</span></div>` : ''}</div>
            </a>`)}</div>
            ${mine.length > shown.length ? html`<div style="padding:12px 16px">${button({ href: `#/clients?iface=${s.id}`, label: t('Show all {n} clients', { n: mine.length }), size: 'sm' })}</div>` : ''}`
          : html`<div class="empty">${icon('clients')}<h3>${t('No clients on {name} yet', { name: s.iface })}</h3><div>${t('Add a phone or laptop and scan its QR code.')}</div>
              <div style="margin-top:12px">${button({ label: t('New client'), icon: 'plus', variant: 'primary', attrs: { 'data-new-client': true } })}</div></div>`}
        </section>
        <section class="card">
          <div class="card-head"><h2>${t('Connection details')}</h2><span class="spacer"></span><a class="small" href="#/networks/${s.id}?tab=settings">${t('Edit')}</a></div>
          <div class="card-body"><dl class="kv">
            <dt>${t('Endpoint')}</dt><dd>${endpoint ? copyable(endpoint) : html`<span style="color:var(--warning-text)">${t('Not set')}</span> <a class="small" href="#/networks/${s.id}?tab=settings">${t('Set it')}</a>`}</dd>
            <dt>${t('Public key')}</dt><dd>${copyable(s.publicKey, { display: `${s.publicKey.slice(0, 12)}…` })}</dd>
            <dt>${t('Subnet')}</dt><dd class="mono">${s.network}${s.network6 ? html`<br>${s.network6}` : ''}</dd>
            <dt>${t('Server address')}</dt><dd class="mono">${s.address.split('/')[0]}</dd>
            <dt>${t('Tunnel')}</dt><dd>${tunnelMode(s.allowedIps)}</dd>
            <dt>DNS</dt><dd class="mono">${s.dns || t('None')}</dd>
            <dt>Keepalive</dt><dd>${s.keepalive ? `${s.keepalive} s` : t('Off')}</dd>
            <dt>MTU</dt><dd>${s.mtu || t('Automatic')}</dd>
            ${list.length > 1 ? html`<dt>${t('Other networks')}</dt><dd>${s.crossInterface ? t('Can reach them') : t('Isolated')}</dd>` : ''}
            <dt>${t('Between clients')}</dt><dd>${s.clientIsolation ? t('Blocked') : t('Allowed')}</dd>
          </dl></div>
        </section>
      </div>`;
  }

  // ------------------------------------------------------------ settings
  function settingsForm() {
    return html`${tabs()}
      <form class="stack net-settings" data-form novalidate>
        <div class="form-error" hidden></div>
        <section class="card">
          <div class="card-head"><h2>${t('Address')}</h2><span class="sub">${t('How clients reach this network')}</span></div>
          <div class="card-body form-grid">
            <div class="field span-2"><label for="s-host">${t('Public address (endpoint)')}</label>
              <div class="row"><input class="input mono" id="s-host" name="host" placeholder="${t('{host} or {ip}', { host: 'vpn.example.com', ip: '203.0.113.10' })}" value="${s.host}">
                ${button({ label: t('Use {host}', { host: location.hostname }), attrs: { 'data-use-host': true, title: t('Use the address you opened this page with') } })}</div>
              <div class="hint">${t('Domain name or public IP of this server. Written into every client config.')}</div></div>
            <div class="field"><label for="s-port">${t('Listen port (UDP)')}</label>
              <input class="input" id="s-port" name="port" type="number" min="1" max="65535" value="${s.port}">
              <div class="hint">${t('Open this UDP port in your cloud firewall.')}</div></div>
            <div class="field"><label for="s-mtu">MTU</label>
              <input class="input" id="s-mtu" name="mtu" type="number" min="1280" max="9000" placeholder="${t('Automatic (1420)')}" value="${s.mtu ?? ''}"></div>
            <div class="field"><label for="s-addr">${t('VPN subnet (IPv4)')}</label>
              <input class="input mono" id="s-addr" name="address" value="${s.address}">
              <div class="hint">${t('Server address and size, e.g. 10.8.0.1/24 (253 clients).')}</div></div>
            <div class="field"><label for="s-addr6">${t('VPN subnet (IPv6)')} <span class="muted">${t('optional')}</span></label>
              <input class="input mono" id="s-addr6" name="address6" placeholder="fd42:42:42::1/64" value="${s.address6}">
              <div class="hint">${t('Leave empty to use IPv4 only.')}</div></div>
          </div>
        </section>

        <section class="card">
          <div class="card-head"><h2>${t('Client defaults')}</h2><span class="sub">${t('Used unless a client overrides them')}</span></div>
          <div class="card-body form-grid">
            <div class="field span-2"><label for="s-dns">${t('DNS servers')}</label>
              <input class="input mono" id="s-dns" name="dns" placeholder="1.1.1.1, 1.0.0.1" value="${s.dns}">
              <div class="chips">
                ${chip({ label: 'Cloudflare', attrs: { 'data-dns': '1.1.1.1, 1.0.0.1' } })}
                ${chip({ label: 'Google', attrs: { 'data-dns': '8.8.8.8, 8.8.4.4' } })}
                ${chip({ label: 'Quad9', attrs: { 'data-dns': '9.9.9.9, 149.112.112.112' } })}
                ${chip({ label: t('AdGuard (blocks ads)'), attrs: { 'data-dns': '94.140.14.14, 94.140.15.15' } })}
              </div></div>
            <div class="field span-2"><label for="s-allowed">Allowed IPs</label>
              <input class="input mono" id="s-allowed" name="allowedIps" value="${s.allowedIps}">
              <div class="chips">
                ${chip({ label: t('All traffic (full tunnel)'), attrs: { 'data-allowed': '0.0.0.0/0, ::/0' } })}
                ${chip({ label: t('VPN subnet only (split tunnel)'), attrs: { 'data-allowed': [s.network, s.network6].filter(Boolean).join(', ') } })}
              </div>
              <div class="hint">${t('Which destinations clients send through the VPN.')}</div></div>
            <div class="field"><label for="s-ka">Persistent keepalive</label>
              <div class="input-group"><input class="input" id="s-ka" name="keepalive" type="number" min="0" max="3600" value="${s.keepalive}"><span class="addon">${t('sec')}</span></div>
              <div class="hint">${t('25 keeps clients reachable behind NAT. 0 disables it.')}</div></div>
          </div>
        </section>

        <section class="card">
          <div class="card-head"><h2>${t('Access')}</h2><span class="sub">${t('Who can talk to whom')}</span></div>
          <div class="card-body stack" style="gap:16px">
            <label class="switch"><input type="checkbox" name="clientIsolation" ${s.clientIsolation ? 'checked' : ''}><span class="track"></span>
              <span><span>${t('Block traffic between clients')}</span><span class="hint" style="display:block">${t('Clients can still reach the internet and the server.')}</span></span></label>
            ${list.length > 1 ? html`<label class="switch"><input type="checkbox" name="crossInterface" ${s.crossInterface ? 'checked' : ''}><span class="track"></span>
              <span><span>${t('Let clients of {name} reach other networks', { name: s.iface })}</span><span class="hint" style="display:block">${t('Off: each network is on its own. Replies always flow, so other networks you allowed can still reach {name}.', { name: s.iface })}</span></span></label>` : ''}
          </div>
        </section>

        <section class="card">
          <div class="card-body">
            <details class="advanced" ${s.postUp || s.postDown || s.preUp || s.preDown || s.table || s.fwMark ? 'open' : ''}>
              <summary>${icon('chevronRight')}${t('Routing & firewall (advanced)')}</summary>
              <div class="form-grid">
                <div class="field"><label for="s-wan">${t('Internet interface')}</label>
                  <input class="input mono" id="s-wan" name="wanIface" value="${s.wanIface}">
                  <div class="hint">${t('Traffic from clients is NAT-ed out of this interface.')}</div></div>
                <div class="field"><label for="s-table">${t('Routing table')}</label>
                  <input class="input mono" id="s-table" name="table" placeholder="auto" value="${s.table || ''}">
                  <div class="hint">${th('{off} = add no routes, a number or name = use that table (policy routing).', { off: html`<code>off</code>` })}</div></div>
                <div class="field"><label for="s-fwmark">FwMark</label>
                  <input class="input mono" id="s-fwmark" name="fwMark" placeholder="off" value="${s.fwMark || ''}">
                  <div class="hint">${th("Marks WireGuard's own packets, e.g. {example}, for policy routing.", { example: html`<code>0xca6c</code>` })}</div></div>
                <div class="field span-2"><label for="s-preup">PreUp</label>
                  <textarea class="textarea mono" id="s-preup" name="preUp" rows="2" placeholder="${t('Runs before the interface is created (optional)')}">${s.preUp || ''}</textarea></div>
                <div class="field span-2"><label for="s-up">PostUp</label>
                  <textarea class="textarea mono" id="s-up" name="postUp" rows="3" placeholder="${s.defaultPostUp}">${s.postUp}</textarea>
                  <div class="hint">${t('Leave empty to use the generated NAT rules shown as placeholder. Hooks run as root.')}</div></div>
                <div class="field span-2"><label for="s-predown">PreDown</label>
                  <textarea class="textarea mono" id="s-predown" name="preDown" rows="2" placeholder="${t('Runs before the interface is removed (optional)')}">${s.preDown || ''}</textarea></div>
                <div class="field span-2"><label for="s-down">PostDown</label>
                  <textarea class="textarea mono" id="s-down" name="postDown" rows="3" placeholder="${s.defaultPostDown}">${s.postDown}</textarea></div>
              </div>
            </details>
          </div>
        </section>

        <section class="card danger-zone">
          <div class="card-head"><h2>${t('Danger zone')}</h2></div>
          <div class="card-body stack" style="gap:14px">
            <div class="row wrap" style="gap:12px;justify-content:space-between">
              <div class="small text-2" style="max-width:520px">${th('{title} Every device on {name} must import its updated config. Do this if the key may have leaked.', { title: html`<strong style="color:var(--text)">${t('Rotate server key.')}</strong>`, name: s.iface })}</div>
              ${button({ label: t('Rotate server key'), icon: 'key', variant: 'danger', attrs: { 'data-rotate': true } })}</div>
            ${list.length > 1 ? html`<div class="row wrap" style="gap:12px;justify-content:space-between">
              <div class="small text-2" style="max-width:520px">${th('{title} Stops the network and removes its config. Its clients must be removed first.', { title: html`<strong style="color:var(--text)">${t('Delete {name}.', { name: s.iface })}</strong>` })}</div>
              ${button({ label: t('Delete {name}', { name: s.iface }), icon: 'trash', variant: 'danger', attrs: { 'data-delete': true } })}</div>` : ''}
          </div>
        </section>

        <div class="save-bar dirty" data-savebar hidden>
          <span class="unsaved">${t('Unsaved changes')}</span>
          <div class="grow small text-2 hide-sm">${t('Changing the address, port or subnet means every device must re-import its config.')}</div>
          ${button({ label: t('Discard'), variant: 'ghost', attrs: { 'data-reset': true } })}
          ${button({ label: t('Save {name}', { name: s.iface }), variant: 'primary', type: 'submit' })}
        </div>
      </form>`;
  }

  function bindSettings() {
    const form = root.querySelector('[data-form]');
    const saveBar = root.querySelector('[data-savebar]');
    const initial = JSON.stringify(formData(form));
    dirty = false;
    const checkDirty = () => {
      dirty = JSON.stringify(formData(form)) !== initial;
      saveBar.hidden = !dirty;
    };
    form.addEventListener('input', checkDirty);
    form.addEventListener('change', checkDirty);
    form.querySelector('[data-use-host]').addEventListener('click', () => { form.host.value = location.hostname; form.host.focus(); checkDirty(); });
    form.addEventListener('click', (e) => {
      const dns = e.target.closest('[data-dns]');
      if (dns) form.dns.value = dns.dataset.dns;
      const al = e.target.closest('[data-allowed]');
      if (al) form.allowedIps.value = al.dataset.allowed;
      if (dns || al) checkDirty();
    });
    form.querySelector('[data-reset]').addEventListener('click', () => { dirty = false; render(); });
    form.querySelector('[data-rotate]').addEventListener('click', rotate);
    form.querySelector('[data-delete]')?.addEventListener('click', remove);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const d = formData(form);
      const btn = form.querySelector('[type=submit]');
      if (['port', 'address', 'address6', 'host'].some((k) => String(d[k]) !== String(s[k] ?? ''))) {
        const ok = await confirmDialog({
          title: t('Apply network changes to {name}?', { name: s.iface }),
          message: t('Connected devices will drop and must import their updated config (new QR code) before they can reconnect.'),
          confirmLabel: t('Save and apply'),
        });
        if (!ok) return;
      }
      try {
        const res = await busy(btn, () => put(`/api/interfaces/${s.id}`, { ...d, mtu: d.mtu === '' ? null : d.mtu }));
        toastResult(res, res.changed.length ? (res.restart ? t('Saved. {name} restarted', { name: s.iface }) : t('Saved')) : t('Nothing changed'));
        dirty = false;
        await reload();
        app.changed();
      } catch (err) {
        showFormError(form, err);
      }
    });
  }

  // ------------------------------------------------------------ actions
  async function restart(btn) {
    const ok = await confirmDialog({ title: t('Restart {name}?', { name: s.iface }), message: t('Its clients disconnect for a moment and reconnect automatically.'), confirmLabel: t('Restart') });
    if (!ok) return;
    try {
      const res = await busy(btn, () => post(`/api/interfaces/${s.id}/restart`));
      toastResult(res, t('{name} restarted', { name: s.iface }));
      await reload();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function viewConfig() {
    const { text } = await get(`/api/interfaces/${s.id}/config`);
    const pre = document.createElement('pre');
    pre.className = 'config';
    pre.textContent = text;
    const m = modal({ title: `${s.iface}.conf`, sub: t('Generated server config (keys hidden)'), wide: true, body: '' });
    m.el.querySelector('.modal-body').append(pre);
  }

  async function rotate() {
    const ok = await confirmDialog({
      title: t('Rotate the server key of {name}?', { name: s.iface }),
      message: t('A new server key pair is generated. All {n} devices on {name} stop connecting until they import their updated config (QR codes and templates change). Do this if the server key may have leaked.', { n: s.clients, name: s.iface }),
      confirmLabel: t('Rotate server key'),
      danger: true,
    });
    if (!ok) return;
    try {
      const res = await post(`/api/interfaces/${s.id}/rotate-keys`);
      toastResult(res, t('Server key rotated. Send every device its new config'));
      await reload();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function remove() {
    const ok = await confirmDialog({
      title: t('Delete {name}?', { name: s.iface }),
      message: s.clients
        ? t('{name} still has {n} clients. Delete them or move them to another network first.', { name: s.iface, n: s.clients })
        : t('The network is stopped and its config file removed. Port {port}/udp is no longer used.', { port: s.port }),
      confirmLabel: t('Delete network'),
      danger: true,
      typeToConfirm: s.clients ? null : s.iface,
    });
    if (!ok) return;
    try {
      await del(`/api/interfaces/${s.id}`);
      invalidateInterfaces();
      dirty = false;
      toast(t('{name} deleted', { name: s.iface }));
      await app.refreshStatus();
      location.hash = '#/networks';
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  // ------------------------------------------------------------ render
  function render() {
    if (tab === 'settings') {
      root.innerHTML = String(settingsForm());
      bindSettings();
    } else {
      root.innerHTML = String(overview());
    }
  }

  async function reload() {
    invalidateInterfaces();
    [list, clients] = await Promise.all([interfaces(true), get('/api/clients')]);
    s = list.find((x) => x.id === id) || s;
    await app.refreshStatus();
    header();
    if (tab === 'settings' && dirty) return; // never wipe unsaved edits
    render();
  }

  on(root, 'click', '[data-new-client]', () => openClientForm(null, { interfaceId: s.id, onSaved: () => { app.changed(); reload(); } }));

  clients = await get('/api/clients');
  render();

  // The overview is live: client states and speeds refresh every few seconds
  const timer = setInterval(async () => {
    if (document.hidden || tab !== 'overview') return;
    try {
      clients = await get('/api/clients');
      root.innerHTML = String(overview());
    } catch { /* transient */ }
  }, 5000);
  const onChanged = () => reload().catch(() => {});
  window.addEventListener('app:changed', onChanged);
  return () => {
    clearInterval(timer);
    window.removeEventListener('app:changed', onChanged);
    app.isDirty = null;
  };
}
