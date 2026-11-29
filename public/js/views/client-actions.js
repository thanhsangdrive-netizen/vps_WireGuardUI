// Client create/edit form, "connect a device" dialog and the per-client action menu.

import { get, post, put, del, api } from '../api.js';
import {
  html, icon, button, chip, modal, toast, toastResult, confirmDialog, copyText, formData, showFormError,
  fmtBytes, timeAgo, timeUntil, on, busy, t, th, locale,
} from '../ui.js';
import { commandPanel } from '../setup-command.js';

const GB = 1024 ** 3;

let ifaceCache = null;
/** All WireGuard interfaces with their public settings (cached). */
export async function interfaces(force = false) {
  if (!ifaceCache || force) ifaceCache = await get('/api/interfaces');
  return ifaceCache;
}
export const invalidateInterfaces = () => { ifaceCache = null; };

// ------------------------------------------------------------------ groups
let groupCache = null;
/** { groups, kinds, colors, ungrouped } */
export async function groupsData(force = false) {
  if (!groupCache || force) groupCache = await get('/api/groups');
  return groupCache;
}
export const invalidateGroups = () => { groupCache = null; };

export const KIND_META = {
  people: { label: t('People'), icon: 'user', hint: t('Phones and laptops used by a person') },
  machines: { label: t('Machines'), icon: 'server', hint: t('Servers, NAS, IoT: always-on devices') },
  sites: { label: t('Sites'), icon: 'router', hint: t('Routers that connect a whole LAN') },
  guests: { label: t('Guests'), icon: 'clock', hint: t('Temporary or external access') },
  other: { label: t('Other'), icon: 'clients', hint: t('Anything else') },
};

/** Colour dot + name. The dot carries identity; the text stays in text colours. */
export function groupChip(name, color, { small = false } = {}) {
  if (!name) return '';
  return html`<span class="group-chip ${small ? 'sm' : ''}"><span class="gdot" style="background:var(--cat-${color || 'blue'})"></span>${name}</span>`;
}

export async function openGroupForm(group = null, { onSaved } = {}) {
  const { kinds, colors } = await groupsData();
  const g = group || { kind: 'people', color: null, name: '', description: '' };
  const isNew = !group;
  return new Promise((resolve) => {
    let saved = null;
    const m = modal({
      title: isNew ? t('New group') : t('Edit {name}', { name: g.name }),
      sub: t('Groups sort clients by who or what uses them: people, machines, sites or any team.'),
      body: html`<form id="group-form" class="form-grid" novalidate>
          <div class="form-error span-2" hidden></div>
          <div class="field span-2"><label for="g-name">${t('Name')}</label>
            <input class="input" id="g-name" name="name" maxlength="48" required placeholder="${t('e.g. Sales team, Office servers')}" value="${g.name}" autofocus></div>
          <div class="field span-2"><span class="label">${t('Used for')}</span>
            <div class="kind-picker" role="radiogroup">${kinds.map((k) => html`<label class="kind-option">
              <input type="radio" name="kind" value="${k}" ${g.kind === k ? 'checked' : ''}>
              <span class="kind-card">${icon(KIND_META[k].icon)}<strong>${KIND_META[k].label}</strong><span class="muted small">${KIND_META[k].hint}</span></span></label>`)}</div></div>
          <div class="field span-2"><span class="label">${t('Colour')}</span>
            <div class="color-picker" role="radiogroup">${colors.map((c, i) => html`<label class="color-option" title="${t(c)}">
              <input type="radio" name="color" value="${c}" ${(g.color || colors[0]) === c ? 'checked' : ''} aria-label="${t(c)}"><span style="background:var(--cat-${c})"></span></label>`)}</div></div>
          <div class="field span-2"><label for="g-desc">${t('Description')} <span class="muted">${t('(optional)')}</span></label>
            <input class="input" id="g-desc" name="description" maxlength="200" placeholder="${t('Who or what belongs here?')}" value="${g.description || ''}"></div>
        </form>`,
      foot: html`${button({ label: t('Cancel'), attrs: { 'data-close': true } })}${button({ label: isNew ? t('Create group') : t('Save group'), variant: 'primary', type: 'submit', attrs: { form: 'group-form' } })}`,
      onClose: () => resolve(saved),
    });
    const form = m.el.querySelector('form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = m.el.querySelector('[type=submit]');
      btn.disabled = true;
      try {
        const body = formData(form);
        const res = isNew ? await post('/api/groups', body) : await put(`/api/groups/${g.id}`, body);
        invalidateGroups();
        saved = res.group;
        toast(isNew ? t('Group "{name}" created', { name: res.group.name }) : t('Group saved'));
        onSaved?.(res.group);
        m.close();
      } catch (err) {
        showFormError(form, err);
        btn.disabled = false;
      }
    });
  });
}

/** Human status for a client: { cls, label, detail } */
export function clientStatus(c) {
  if (!c.enabled) {
    if (c.disabledReason === 'expired') return { cls: 'critical', dot: 'critical', label: t('Expired') };
    if (c.disabledReason === 'quota') return { cls: 'critical', dot: 'critical', label: t('Data limit reached') };
    return { cls: 'disabled', dot: '', label: t('Disabled') };
  }
  if (c.online) return { cls: 'online', dot: 'online', label: t('Online') };
  if (c.lastHandshake) return { cls: 'offline', dot: '', label: t('Offline'), detail: t('Seen {ago}', { ago: timeAgo(c.lastHandshake) }) };
  return { cls: 'offline', dot: '', label: t('Never connected') };
}

/** Badges: expiring soon, near data limit, site-to-site, device-held key. */
export function clientBadges(c, { info = true } = {}) {
  const out = [];
  if (c.enabled && c.expiresAt) {
    const left = c.expiresAt - Date.now();
    if (left < 3 * 86400000) out.push(html`<span class="badge warning">${icon('clock')}${t('Expires {when}', { when: timeUntil(c.expiresAt) })}</span>`);
  }
  if (c.enabled && c.quotaBytes && c.quotaUsed / c.quotaBytes >= 0.9) {
    out.push(html`<span class="badge warning">${icon('gauge')}${t('{pct}% of limit', { pct: Math.round((c.quotaUsed / c.quotaBytes) * 100) })}</span>`);
  }
  if (info && c.routedIps) out.push(html`<span class="badge accent" title="${t('Routes {ips}', { ips: c.routedIps })}">${icon('globe')}${t('Site')}</span>`);
  if (info && c.exit) out.push(html`<span class="badge accent" title="${t('Internet exit: {n} devices go out through it', { n: c.exit.users })}">${icon('globe')}${t('Exit')}</span>`);
  if (info && c.exitVia) out.push(html`<span class="badge" title="${t('Goes out to the internet through {name}', { name: c.exitVia.name })}">${icon('globe')}${t('Via {name}', { name: c.exitVia.name })}</span>`);
  if (info && c.keyMode === 'device') out.push(html`<span class="badge" title="${t('The private key stays on the device')}">${icon('key')}${t('Own key')}</span>`);
  if (info && c.firewall) out.push(html`<span class="badge" title="${t('Only allowed: {rules}', { rules: c.firewall })}">${icon('shield')}${t('Restricted')}</span>`);
  if (info && c.monitor === false) out.push(html`<span class="badge" title="${t('Left out of monitoring: its sites and traffic are not logged')}">${icon('eye')}${t('Not monitored')}</span>`);
  return out;
}

export function statusHtml(c) {
  const s = clientStatus(c);
  return html`<span class="status ${s.cls}"><span class="dot ${s.dot}"></span>${s.label}</span>`;
}

// ------------------------------------------------------------------ form
const EXPIRY_PRESETS = [
  { key: '', label: t('Never') },
  { key: '1', label: t('1 day') },
  { key: '7', label: t('7 days') },
  { key: '30', label: t('30 days') },
  { key: '90', label: t('90 days') },
];

/** Timestamp -> value for <input type="datetime-local"> in the browser's time zone. */
const toDateTimeInput = (ts) => {
  if (!ts) return '';
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

export async function openClientForm(client = null, { onSaved, interfaceId = null, groupId = null } = {}) {
  const [ifs, allClients, gd] = await Promise.all([interfaces(), get('/api/clients'), groupsData(true)]);
  const groupOptions = (selected) => html`<option value="">${t('No group')}</option>
    ${gd.groups.map((x) => html`<option value="${x.id}" ${String(x.id) === String(selected) ? 'selected' : ''}>${x.name} (${KIND_META[x.kind]?.label || x.kind})</option>`)}
    <option value="__new">${t('+ New group…')}</option>`;
  const isNew = !client;
  const c = client || {};
  const startIface = ifs.find((s) => s.id === (c.interfaceId || interfaceId)) || ifs[0];
  const quotaGB = c.quotaBytes ? +(c.quotaBytes / GB).toFixed(2) : '';
  const deviceKey = c.keyMode === 'device';
  const hasAdvanced = !isNew && (c.mtu || c.dns || c.allowedIps || c.keepalive !== null);
  const hasSite = !isNew && (c.routedIps || c.peerEndpoint || c.peerKeepalive);

  const m = modal({
    title: isNew ? t('New client') : t('Edit {name}', { name: c.name }),
    sub: isNew ? t('Creates keys and an IP address automatically. You can connect a device right after.') : '',
    body: html`
      <form id="client-form" novalidate>
        <div class="form-error" hidden></div>
        <div class="form-grid">
          <div class="field span-2"><label for="cf-name">${t('Name')}</label>
            <input class="input" id="cf-name" name="name" maxlength="64" required placeholder="${t('e.g. Alice\'s iPhone')}" value="${c.name || ''}" autofocus></div>
          <div class="field"><label for="cf-group">${t('Group')}</label>
            <select class="select" id="cf-group" name="groupId">${groupOptions(isNew ? groupId : c.groupId)}</select>
            <div class="hint">${t('Who or what uses it: a person, a machine, a site…')}</div></div>
          <div class="field"><label for="cf-note">${t('Note')} <span class="muted">${t('(optional)')}</span></label>
            <input class="input" id="cf-note" name="note" maxlength="500" placeholder="${t('e.g. Alice, finance team')}" value="${c.note || ''}"></div>
          ${ifs.length > 1 ? html`<div class="field span-2"><label for="cf-iface">${t('Network')}</label>
            ${isNew
              ? html`<select class="select" id="cf-iface" name="interfaceId">${ifs.map((s) => html`<option value="${s.id}" ${s.id === startIface.id ? 'selected' : ''}>${s.iface} (${s.network}, ${t('port {port}', { port: s.port })})</option>`)}</select>`
              : html`<input class="input mono" value="${startIface.iface} (${startIface.network})" disabled>`}</div>` : ''}

          <div class="field span-2"><label for="cf-exp">${t('Access expires')}</label>
            <div class="row wrap">
              <div class="chips" data-exp-chips>${EXPIRY_PRESETS.map((p) => chip({ label: p.label, active: !c.expiresAt && !p.key, attrs: { 'data-days': p.key } }))}</div>
              <input class="input" id="cf-exp" type="datetime-local" name="expiresAt" value="${toDateTimeInput(c.expiresAt)}" style="width:auto;flex:1;min-width:200px">
            </div>
            <div class="hint">${t('The client is disabled automatically at that date and time (your time zone).')}</div></div>

          <div class="field"><label for="cf-quota">${t('Data limit')}</label>
            <div class="input-group"><input class="input" id="cf-quota" name="quotaGB" type="number" min="0" step="any" placeholder="${t('Unlimited')}" value="${quotaGB}"><span class="addon">GB</span></div></div>
          <div class="field"><span class="label">${t('Limit period')}</span>
            <label class="switch" style="height:38px"><input type="checkbox" name="monthly" ${c.quotaPeriod === 'monthly' ? 'checked' : ''}><span class="track"></span><span class="text-2">${t('Reset every month')}</span></label></div>
        </div>

        <details class="advanced" style="margin-top:18px" ${!isNew && deviceKey ? 'open' : ''}>
          <summary>${icon('chevronRight')}${t('Keys')}</summary>
          <div class="form-grid">
            ${deviceKey ? '' : html`<div class="field span-2"><div class="seg" data-keymode>
              <button type="button" data-mode="server" class="active">${isNew ? t('Generate keys here') : t('Keys generated here')}</button>
              <button type="button" data-mode="device">${t('Device\'s own key')}</button></div>
              <div class="hint" data-mode-hint>${isNew ? t('Easiest: you get a QR code and a ready-to-use config.') : t('The device uses the config/QR code from this server.')}</div></div>`}
            <div class="field span-2" data-pk-field ${deviceKey ? '' : 'hidden'}><label for="cf-pk">${t('Device public key')}</label>
              <input class="input mono" id="cf-pk" name="publicKey" placeholder="${t('44 characters ending in =')}" value="${deviceKey ? c.publicKey : ''}" autocomplete="off" spellcheck="false">
              <div class="hint">${th('Run {cmd} on the device (or create a tunnel in the WireGuard app) and paste the public key. The private key never leaves the device, so there is no QR code. You get a config template instead.', { cmd: html`<code>wg genkey | tee private.key | wg pubkey</code>` })}</div></div>
            <div class="field span-2"><label class="switch"><input type="checkbox" name="presharedKey" ${isNew || c.hasPresharedKey ? 'checked' : ''}><span class="track"></span><span>${t('Preshared key')} <span class="muted">${isNew ? t('(extra post-quantum protection)') : t('(extra post-quantum protection; changing it means the device needs the new config)')}</span></span></label></div>
          </div>
        </details>

        <details class="advanced" style="margin-top:14px" ${hasAdvanced ? 'open' : ''}>
          <summary>${icon('chevronRight')}${t('Network')}</summary>
          <div class="form-grid">
            <div class="field"><label for="cf-addr">${t('IP address')}</label>
              <input class="input mono" id="cf-addr" name="address" placeholder="${t('Automatic')}" value="${c.address ? c.address.split('/')[0] : ''}">
              <div class="hint" data-subnet-hint>${t('Inside {network}', { network: startIface.network })}</div></div>
            <div class="field"><label for="cf-mtu">MTU</label>
              <input class="input" id="cf-mtu" name="mtu" type="number" min="1280" max="9000" placeholder="${startIface.mtu || t('Server default')}" value="${c.mtu ?? ''}"></div>
            <div class="field span-2"><label for="cf-allowed">${t('Allowed IPs (what the device sends through the VPN)')}</label>
              <input class="input mono" id="cf-allowed" name="allowedIps" placeholder="${startIface.allowedIps}" value="${c.allowedIps || ''}">
              <div class="chips" style="margin-top:4px" data-allowed-chips></div></div>
            <div class="field"><label for="cf-dns">${t('DNS servers')}</label>
              <input class="input mono" id="cf-dns" name="dns" placeholder="${startIface.dns || t('None')}" value="${c.dns || ''}"></div>
            <div class="field"><label for="cf-ka">${t('Persistent keepalive')}</label>
              <div class="input-group"><input class="input" id="cf-ka" name="keepalive" type="number" min="0" max="3600" placeholder="${startIface.keepalive}" value="${c.keepalive ?? ''}"><span class="addon">${t('sec')}</span></div></div>
          </div>
        </details>

        <details class="advanced" style="margin-top:14px" ${c.firewall ? 'open' : ''}>
          <summary>${icon('chevronRight')}${t('Access rules (firewall)')}</summary>
          <div class="form-grid">
            <div class="field span-2"><label class="switch"><input type="checkbox" data-fw-on ${c.firewall ? 'checked' : ''}><span class="track"></span>
              <span>${t('Only allow the destinations below')} <span class="muted">${t('(off: this client can reach everything the network allows)')}</span></span></label></div>
            <div class="field span-2" data-fw-field ${c.firewall ? '' : 'hidden'}><label for="cf-fw">${t('Allowed destinations')}</label>
              <textarea class="textarea mono" id="cf-fw" name="firewall" rows="4" spellcheck="false" placeholder="192.168.1.0/24&#10;10.0.0.5:443/tcp&#10;any:443/tcp">${(c.firewall || '').split(', ').join('\n')}</textarea>
              <div class="chips" style="margin-top:4px" data-fw-chips>
                ${chip({ label: t('Web only (HTTP/HTTPS)'), attrs: { 'data-fw-add': 'any:80/tcp, any:443/tcp' } })}
                ${chip({ label: t('This VPN network only'), attrs: { 'data-fw-add': 'vpn' } })}
              </div>
              <div class="hint">${th('One per line: a network ({net}), a host and port ({hostPort}, add {tcp} or {udp}), a port range ({range}), ping ({icmp}), or a port anywhere ({any}). Everything else is blocked, including the server itself. DNS to this client\'s DNS servers is always allowed.', {
                net: html`<code>192.168.1.0/24</code>`,
                hostPort: html`<code>10.0.0.5:443</code>`,
                tcp: html`<code>/tcp</code>`,
                udp: html`<code>/udp</code>`,
                range: html`<code>:8000-8100</code>`,
                icmp: html`<code>/icmp</code>`,
                any: html`<code>any:443/tcp</code>`,
              })}</div></div>
          </div>
        </details>

        <details class="advanced" style="margin-top:14px" ${c.monitor === false ? 'open' : ''}>
          <summary>${icon('chevronRight')}${t('Monitoring')}</summary>
          <div class="form-grid">
            <div class="field span-2"><label class="switch"><input type="checkbox" name="monitor" ${c.monitor !== false ? 'checked' : ''}><span class="track"></span>
              <span>${t('Include this client in monitoring')} <span class="muted">${t('(off: its sites and traffic are never logged; its connections still are)')}</span></span></label></div>
          </div>
        </details>

        <details class="advanced" style="margin-top:14px" ${hasSite ? 'open' : ''}>
          <summary>${icon('chevronRight')}${t('Site-to-site & server side')}</summary>
          <div class="form-grid">
            <div class="field span-2"><label for="cf-routed">${t('Networks behind this client')}</label>
              <input class="input mono" id="cf-routed" name="routedIps" placeholder="${t('e.g. {example}', { example: '192.168.1.0/24' })}" value="${c.routedIps || ''}">
              <div class="hint">${t('For a router or server that connects a whole LAN. The server routes these networks to this client. The device itself must forward traffic (IP forwarding on).')}</div></div>
            <div class="field"><label for="cf-pep">${t('Server connects to')}</label>
              <input class="input mono" id="cf-pep" name="peerEndpoint" placeholder="${t('Optional, e.g. {example}', { example: '203.0.113.5:51820' })}" value="${c.peerEndpoint || ''}">
              <div class="hint">${t('Only for peers with a fixed public address.')}</div></div>
            <div class="field"><label for="cf-pka">${t('Server-side keepalive')}</label>
              <div class="input-group"><input class="input" id="cf-pka" name="peerKeepalive" type="number" min="0" max="3600" placeholder="${t('Off')}" value="${c.peerKeepalive ?? ''}"><span class="addon">${t('sec')}</span></div></div>
          </div>
        </details>

        <details class="advanced" style="margin-top:14px" ${c.exit ? 'open' : ''}>
          <summary>${icon('chevronRight')}${t('Internet exit')}</summary>
          <div class="form-grid">
            <div class="field span-2"><label class="switch"><input type="checkbox" data-exit-on ${c.exit ? 'checked' : ''}><span class="track"></span>
              <span>${t('Other devices go out to the internet through this one')} <span class="muted">${t('(another Linux server you own, e.g. in another country)')}</span></span></label>
              <div class="hint" data-exit-taken hidden></div></div>
            <div class="field span-2" data-exit-field ${c.exit ? '' : 'hidden'}><span class="label">${t('Who goes through it')}</span>
              <div class="seg seg-fit" data-exit-who>
                <button type="button" data-who="all" class="${!c.exit || c.exit.for === 'all' ? 'active' : ''}">${t('Every device on this network')}</button>
                <button type="button" data-who="some" class="${c.exit && c.exit.for !== 'all' ? 'active' : ''}">${t('Chosen groups and devices')}</button></div>
              <div class="exit-pick" data-exit-pick ${c.exit && c.exit.for !== 'all' ? '' : 'hidden'}></div></div>
            <div class="field span-2" data-exit-field ${c.exit ? '' : 'hidden'}><label for="cf-exit-fb">${t('If it goes offline')}</label>
              <select class="select" id="cf-exit-fb" data-exit-fallback>
                <option value="1" ${!c.exit || c.exit.fallback ? 'selected' : ''}>${t('Its devices go out directly from this server')}</option>
                <option value="0" ${c.exit && !c.exit.fallback ? 'selected' : ''}>${t('Its devices have no internet until it is back')}</option>
              </select>
              <div class="hint">${t('After saving, set that server up with the Linux one-line command from Connect. Only devices that send all their traffic through the VPN use the exit, over IPv4 (IPv6 to the internet is turned off for them).')}</div></div>
          </div>
        </details>
      </form>`,
    foot: html`${button({ label: t('Cancel'), attrs: { 'data-close': true } })}${button({ label: isNew ? t('Create client') : t('Save changes'), icon: isNew ? 'plus' : undefined, variant: 'primary', type: 'submit', attrs: { form: 'client-form' } })}`,
  });

  const form = m.el.querySelector('form');
  let keyMode = deviceKey ? 'device' : 'server';

  // "+ New group…" opens the group editor and selects the new group
  let lastGroup = form.groupId.value;
  form.groupId.addEventListener('change', async () => {
    if (form.groupId.value !== '__new') { lastGroup = form.groupId.value; return; }
    const g = await openGroupForm(null);
    const fresh = await groupsData(true);
    gd.groups = fresh.groups;
    form.groupId.innerHTML = String(groupOptions(g ? g.id : lastGroup));
    lastGroup = form.groupId.value;
    form.groupId.focus();
  });

  // Expiry chips
  const exp = form.expiresAt;
  const chips = form.querySelector('[data-exp-chips]');
  const markChips = () => {
    for (const b of chips.querySelectorAll('.chip')) b.classList.toggle('active', !exp.value && !b.dataset.days);
  };
  on(chips, 'click', '.chip', (e, b) => {
    exp.value = b.dataset.days ? toDateTimeInput(Date.now() + Number(b.dataset.days) * 86400000) : '';
    markChips();
    b.classList.add('active');
  });
  exp.addEventListener('input', markChips);

  // Key mode
  const modeSeg = form.querySelector('[data-keymode]');
  if (modeSeg) {
    on(modeSeg, 'click', '[data-mode]', (e, b) => {
      keyMode = b.dataset.mode;
      for (const x of modeSeg.querySelectorAll('[data-mode]')) x.classList.toggle('active', x === b);
      form.querySelector('[data-pk-field]').hidden = keyMode !== 'device';
      form.querySelector('[data-mode-hint]').textContent = keyMode === 'device'
        ? (isNew ? t('More private: the device generates its own key pair.') : t('Saving switches this client to the device\'s key; the current config stops working.'))
        : (isNew ? t('Easiest: you get a QR code and a ready-to-use config.') : t('The device uses the config/QR code from this server.'));
      if (keyMode === 'device') form.publicKey.focus();
    });
  }

  // Allowed-IPs presets depend on the selected interface
  const currentIface = () => ifs.find((s) => String(s.id) === String(form.interfaceId?.value ?? startIface.id)) || startIface;
  function renderAllowedChips() {
    const s = currentIface();
    const sites = [...new Set(allClients
      .filter((x) => x.interfaceId === s.id && x.id !== c.id && x.routedIps)
      .flatMap((x) => x.routedIps.split(',').map((v) => v.trim())))];
    const vpnOnly = [s.network, s.network6].filter(Boolean).join(', ');
    const presets = [
      { label: t('Server default'), value: '' },
      { label: t('All traffic'), value: '0.0.0.0/0, ::/0' },
      { label: t('VPN subnet only'), value: vpnOnly },
    ];
    if (sites.length) presets.push({ label: t('VPN + site networks'), value: [vpnOnly, ...sites].join(', ') });
    form.querySelector('[data-allowed-chips]').innerHTML = String(html`${presets.map((p) => chip({ label: p.label, attrs: { 'data-allowed': p.value } }))}`);
    form.querySelector('[data-subnet-hint]').textContent = t('Inside {network}', { network: s.network });
    form.allowedIps.placeholder = s.allowedIps;
    form.dns.placeholder = s.dns || t('None');
    form.keepalive.placeholder = s.keepalive;
    form.mtu.placeholder = s.mtu || t('Server default');
  }
  renderAllowedChips();
  form.interfaceId?.addEventListener('change', renderAllowedChips);
  on(form, 'click', '[data-allowed]', (e, b) => { form.allowedIps.value = b.dataset.allowed; });

  // Access rules
  const fwOn = form.querySelector('[data-fw-on]');
  fwOn.addEventListener('change', () => {
    form.querySelector('[data-fw-field]').hidden = !fwOn.checked;
    if (fwOn.checked) form.firewall.focus();
  });
  on(form, 'click', '[data-fw-add]', (e, b) => {
    const s = currentIface();
    const add = b.dataset.fwAdd === 'vpn' ? [s.network, s.network6].filter(Boolean).join('\n') : b.dataset.fwAdd.split(', ').join('\n');
    const cur = form.firewall.value.trim();
    form.firewall.value = cur ? `${cur}\n${add}` : add;
  });

  // Internet exit: one per network, chosen groups and devices of that network
  const exitOn = form.querySelector('[data-exit-on]');
  const exitWho = form.querySelector('[data-exit-who]');
  const exitPick = form.querySelector('[data-exit-pick]');
  const picked = new Set(c.exit && c.exit.for !== 'all' ? c.exit.for : []);
  let whoAll = !c.exit || c.exit.for === 'all';
  function renderExit() {
    const s = currentIface();
    const taken = allClients.find((x) => x.interfaceId === s.id && x.exit && x.id !== c.id);
    const takenHint = form.querySelector('[data-exit-taken]');
    takenHint.hidden = !taken;
    if (taken) takenHint.textContent = t('"{name}" is already the internet exit of this network. A network has one.', { name: taken.name });
    exitOn.disabled = !!taken && !exitOn.checked;
    for (const f of form.querySelectorAll('[data-exit-field]')) f.hidden = !exitOn.checked;
    exitPick.hidden = whoAll;
    const devices = allClients.filter((x) => x.interfaceId === s.id && x.id !== c.id);
    const opt = (value, label, extra = '') => html`<label class="exit-opt"><input type="checkbox" class="check" value="${value}" ${picked.has(value) ? 'checked' : ''}>${extra}<span class="ellipsis">${label}</span></label>`;
    exitPick.innerHTML = String(html`
      ${gd.groups.length ? html`<div class="exit-pick-head">${t('Groups')}</div>${gd.groups.map((g) => opt(`g:${g.id}`, g.name, html`<span class="gdot" style="background:var(--cat-${g.color})"></span>`))}` : ''}
      <div class="exit-pick-head">${t('Devices')}</div>
      ${devices.length ? devices.map((x) => opt(`c:${x.id}`, x.name)) : html`<div class="muted small">${t('No other devices on this network yet.')}</div>`}`);
  }
  renderExit();
  exitOn.addEventListener('change', renderExit);
  form.interfaceId?.addEventListener('change', () => { picked.clear(); renderExit(); });
  on(exitWho, 'click', '[data-who]', (e, b) => {
    whoAll = b.dataset.who === 'all';
    for (const x of exitWho.querySelectorAll('[data-who]')) x.classList.toggle('active', x === b);
    renderExit();
  });
  on(exitPick, 'change', 'input', (e, input) => { if (input.checked) picked.add(input.value); else picked.delete(input.value); });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = formData(form);
    const body = {
      name: d.name,
      note: d.note,
      groupId: d.groupId && d.groupId !== '__new' ? Number(d.groupId) : null,
      expiresAt: d.expiresAt ? new Date(d.expiresAt).getTime() : null,
      quotaBytes: d.quotaGB ? Math.round(Number(d.quotaGB) * GB) : null,
      quotaPeriod: d.monthly ? 'monthly' : 'none',
      allowedIps: d.allowedIps,
      dns: d.dns,
      keepalive: d.keepalive,
      mtu: d.mtu,
      routedIps: d.routedIps,
      firewall: fwOn.checked ? d.firewall : '',
      monitor: d.monitor,
      peerEndpoint: d.peerEndpoint,
      peerKeepalive: d.peerKeepalive,
      presharedKey: d.presharedKey,
      exit: exitOn.checked
        ? { for: whoAll ? 'all' : [...picked], fallback: form.querySelector('[data-exit-fallback]').value === '1' }
        : null,
    };
    if (d.address) body.address = d.address;
    if (isNew && d.interfaceId) body.interfaceId = Number(d.interfaceId);
    if (keyMode === 'device') {
      if (!d.publicKey.trim()) {
        return showFormError(form, Object.assign(new Error(t('Paste the device\'s public key')), { field: 'publicKey' }));
      }
      body.publicKey = d.publicKey.trim();
    }
    if (body.expiresAt && body.expiresAt < Date.now()) {
      return showFormError(form, Object.assign(new Error(t('Expiry must be in the future')), { field: 'expiresAt' }));
    }
    if (!isNew && keyMode === 'device' && !deviceKey) {
      const ok = await confirmDialog({
        title: t('Switch to the device\'s own key?'),
        message: t('The server forgets the current private key. The config and QR code the device uses now stop working until it is set up with its own key.'),
        confirmLabel: t('Switch key'),
        danger: true,
      });
      if (!ok) return;
    }
    const submit = m.el.querySelector('[type=submit]');
    submit.disabled = true;
    try {
      const res = isNew ? await post('/api/clients', body) : await put(`/api/clients/${c.id}`, body);
      m.close();
      toastResult(res, isNew ? t('Client "{name}" created', { name: res.client.name }) : t('Changes saved'));
      onSaved?.(res.client);
      if (isNew) openConnect(res.client);
    } catch (err) {
      if (err.field === 'quotaBytes') err.field = 'quotaGB';
      showFormError(form, err);
    } finally {
      submit.disabled = false;
    }
  });
}

// --------------------------------------------------------------- connect
const CONNECT_TAB_KEY = 'wgui-connect-tab';
const CONNECT_TABS = [
  { key: 'phone', icon: 'qr', label: () => t('Phone') },
  { key: 'windows', icon: 'monitor', label: () => 'Windows' },
  { key: 'macos', icon: 'laptop', label: () => 'macOS' },
  { key: 'linux', icon: 'monitor', label: () => 'Linux' },
  { key: 'file', icon: 'link', label: () => t('File & link') },
];

export function openConnect(c, { focusShare = false } = {}) {
  if (c.keyMode === 'device') return openTemplate(c);
  const v = Date.now();
  let tab = 'phone';
  try { tab = localStorage.getItem(CONNECT_TAB_KEY) || 'phone'; } catch { /* storage blocked */ }
  if (!CONNECT_TABS.some((x) => x.key === tab)) tab = 'phone';
  if (focusShare) tab = 'file';
  else if (c.exit) tab = 'linux'; // an internet exit is a Linux server

  const m = modal({
    title: t('Connect {name}', { name: c.name }),
    sub: t('Choose the device to set up.'),
    wide: true,
    body: html`
      ${c.exit ? html`<div class="banner info" style="margin-bottom:14px">${icon('globe')}<div class="grow small">${t('This client is an internet exit. Set it up on that Linux server with the Linux command: its config also turns on forwarding and NAT there.')}</div></div>` : ''}
      <div class="connect-tabs" role="tablist" aria-label="${t('Device')}">
        ${CONNECT_TABS.map((x) => html`<button type="button" role="tab" id="ct-${x.key}" data-tab="${x.key}" aria-controls="cp-${x.key}">${icon(x.icon)}${x.label()}</button>`)}
      </div>

      <div class="connect-panel" role="tabpanel" id="cp-phone" aria-labelledby="ct-phone" data-panel="phone" hidden>
        <div class="connect-layout">
          <div class="stack" style="gap:10px;align-items:center">
            <div class="qr-box"><img src="/api/clients/${c.id}/qr.svg?v=${v}" alt="${t('QR code containing the WireGuard configuration for {name}', { name: c.name })}"></div>
            ${button({ label: t('Save QR as PNG'), icon: 'download', variant: 'ghost', size: 'sm', href: `/api/clients/${c.id}/qr.png`, attrs: { download: true } })}
          </div>
          <div class="stack" style="gap:16px">
            <ol class="steps">
              <li><span>${th('Install {app} from the App Store or Google Play.', { app: html`<strong>WireGuard</strong>` })}</span></li>
              <li><span>${th('Open it, tap {plus} → {scan} and point the camera at this code.', { plus: html`<strong>+</strong>`, scan: html`<strong>${t('Scan from QR code')}</strong>` })}</span></li>
              <li><span>${t('Turn the tunnel on. It shows up as online here within a few seconds.')}</span></li>
            </ol>
            <div class="muted small">${t('This code contains the private key. Only show it to the device owner.')}</div>
            <div class="muted small">${th('Setting up a phone that is not with you? Send a link from {tab}.', { tab: html`<button type="button" class="lang-link inline" data-go="file">${t('File & link')}</button>` })}</div>
          </div>
        </div>
      </div>

      <div class="connect-panel" role="tabpanel" id="cp-windows" aria-labelledby="ct-windows" data-panel="windows" hidden></div>
      <div class="connect-panel" role="tabpanel" id="cp-macos" aria-labelledby="ct-macos" data-panel="macos" hidden></div>
      <div class="connect-panel" role="tabpanel" id="cp-linux" aria-labelledby="ct-linux" data-panel="linux" hidden></div>

      <div class="connect-panel stack" role="tabpanel" id="cp-file" aria-labelledby="ct-file" data-panel="file" style="gap:18px" hidden>
        <div class="stack" style="gap:10px">
          <strong>${t('Config file')}</strong>
          <div class="muted small">${th('For macOS, routers and other devices: import it in WireGuard with {import}.', { import: html`<strong>${t('Import tunnel from file')}</strong>` })}</div>
          <div class="row wrap">
            ${button({ label: t('Download .conf'), icon: 'download', variant: 'primary', href: `/api/clients/${c.id}/config`, attrs: { download: true } })}
            ${button({ label: t('Copy config'), icon: 'copy', attrs: { 'data-copy-config': true } })}
            ${button({ label: t('Show'), icon: 'eye', variant: 'ghost', attrs: { 'data-show-config': true } })}
          </div>
          <pre class="config" data-config hidden></pre>
        </div>
        <div class="share-box" data-share>
          <div class="row"><strong class="grow">${t('Share link')}</strong><span class="muted small" data-share-count>${c.shareLinks ? t('{n} active', { n: c.shareLinks }) : ''}</span></div>
          <div class="muted small">${t('A private page with the QR code and download button, handy for sending to someone over chat.')}</div>
          <div class="row wrap">
            <select class="select" data-share-hours style="width:auto" aria-label="${t('Link valid for')}">
              <option value="1">${t('Valid 1 hour')}</option>
              <option value="24" selected>${t('Valid 24 hours')}</option>
              <option value="168">${t('Valid 7 days')}</option>
            </select>
            <label class="switch"><input type="checkbox" data-share-once><span class="track"></span><span class="small">${t('One-time link')}</span></label>
            ${button({ label: t('Create link'), icon: 'link', attrs: { 'data-share-create': true } })}
            ${button({ label: t('Revoke all'), variant: 'danger-ghost', attrs: { 'data-share-revoke': true, hidden: !c.shareLinks } })}
          </div>
          <div data-share-result></div>
        </div>
      </div>`,
  });
  const el = m.el;

  // ------------------------------------------------------------ tabs
  function select(key, { focus = false } = {}) {
    tab = key;
    try { localStorage.setItem(CONNECT_TAB_KEY, key); } catch { /* storage blocked */ }
    for (const b of el.querySelectorAll('[data-tab]')) {
      const on = b.dataset.tab === key;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      if (on && focus) b.focus();
    }
    for (const p of el.querySelectorAll('[data-panel]')) p.hidden = p.dataset.panel !== key;
    if (key === 'windows' || key === 'macos' || key === 'linux') showCommand(key);
  }
  on(el, 'click', '[data-tab]', (e, b) => select(b.dataset.tab));
  on(el, 'click', '[data-go]', (e, b) => select(b.dataset.go, { focus: true }));
  el.querySelector('.connect-tabs').addEventListener('keydown', (e) => {
    const i = CONNECT_TABS.findIndex((x) => x.key === tab);
    const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : null;
    if (next === null) return;
    e.preventDefault();
    select(CONNECT_TABS[(next + CONNECT_TABS.length) % CONNECT_TABS.length].key, { focus: true });
  });

  // ------------------------------------------------------------ one command (Windows / Linux)
  // One command works on any of the systems, once: it is created the first time one of the tabs opens.
  let cmd = null;
  let cmdLoading = null;
  async function showCommand(os) {
    const panel = el.querySelector(`[data-panel="${os}"]`);
    if (!cmd) {
      panel.innerHTML = String(html`<div class="muted small" style="padding:18px 0">${t('Creating a one-time command…')}</div>`);
      try {
        cmdLoading = cmdLoading || post(`/api/clients/${c.id}/connect-command`);
        cmd = await cmdLoading;
        el.querySelector('[data-share-revoke]').hidden = false;
      } catch (err) {
        cmdLoading = null;
        panel.innerHTML = String(html`<div class="banner critical">${icon('alert')}<div class="grow small">${err.message}</div>
          ${button({ label: t('Try again'), size: 'sm', attrs: { 'data-cmd-retry': true } })}</div>`);
        panel.querySelector('[data-cmd-retry]').addEventListener('click', () => showCommand(os));
        return;
      }
      if (tab !== os) return;
    }
    panel.innerHTML = String(commandPanel(os, cmd, {
      hint: t('Works once, on one computer, within {hours} hours. {revoke} in the File & link tab cancels it.', { hours: Math.round((cmd.expiresAt - Date.now()) / 3600000), revoke: t('Revoke all') }),
    }));
  }
  on(el, 'click', '[data-cmd-copy]', (e, b) => copyText(cmd[b.dataset.cmdCopy], t('Command copied')));

  // ------------------------------------------------------------ file
  let configText = null;
  const loadConfig = async () => {
    if (configText === null) configText = await api(`/api/clients/${c.id}/config`);
    return configText;
  };
  el.querySelector('[data-copy-config]').addEventListener('click', async () => copyText(await loadConfig(), t('Config copied')));
  el.querySelector('[data-show-config]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const pre = el.querySelector('[data-config]');
    pre.textContent = await loadConfig();
    pre.hidden = !pre.hidden;
    btn.querySelector('.btn-label').textContent = pre.hidden ? t('Show') : t('Hide');
  });

  // ------------------------------------------------------------ share link
  el.querySelector('[data-share-create]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const hours = Number(el.querySelector('[data-share-hours]').value);
      const oneTime = el.querySelector('[data-share-once]').checked;
      const res = await post(`/api/clients/${c.id}/share`, { hours, oneTime });
      const url = `${location.origin}${res.path}`;
      el.querySelector('[data-share-result]').innerHTML = String(html`
        <div class="field"><div class="input-group"><input class="input mono" readonly value="${url}">${button({ label: t('Copy'), icon: 'copy', attrs: { 'data-copy': url } })}</div>
        <div class="hint">${res.oneTime
          ? t('Works once: the first browser that opens it can use it for 15 minutes, then it stops working. Unused, it expires {date}.', { date: new Date(res.expiresAt).toLocaleString(locale) })
          : t('Expires {date}. Anyone with the link can set up this device.', { date: new Date(res.expiresAt).toLocaleString(locale) })}</div></div>`);
      el.querySelector('[data-share-revoke]').hidden = false;
      el.querySelector('[data-share-result] input').select();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });
  el.querySelector('[data-share-revoke]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    try {
      await del(`/api/clients/${c.id}/share`);
      el.querySelector('[data-share-result]').innerHTML = '';
      el.querySelector('[data-share-count]').textContent = '';
      btn.hidden = true;
      // The one-line command was a one-time link too: it no longer works
      cmd = null;
      cmdLoading = null;
      for (const os of ['windows', 'macos', 'linux']) el.querySelector(`[data-panel="${os}"]`).innerHTML = '';
      toast(t('Share links revoked'));
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  select(tab, { focus: true });
}

/** Device keeps its own private key: show a config template to complete on the device. */
async function openTemplate(c) {
  const text = await api(`/api/clients/${c.id}/config`).catch((err) => { toast(err.message, 'error'); return null; });
  if (text === null) return;
  const m = modal({
    title: t('Set up {name}', { name: c.name }),
    sub: t('This device keeps its own private key, so there is no QR code.'),
    wide: true,
    body: html`
      <ol class="steps">
        <li><span>${t('Copy or download the template below to the device.')}</span></li>
        <li><span>${th('Replace {placeholder} with the private key that belongs to the public key {key}.', {
          placeholder: html`<code>&lt;paste-this-device-private-key-here&gt;</code>`,
          key: html`<code>${c.publicKey.slice(0, 12)}…</code>`,
        })}</span></li>
        <li><span>${th('Import it into WireGuard (or save it as {path} on Linux) and bring the tunnel up.', { path: html`<code>/etc/wireguard/wg0.conf</code>` })}</span></li>
      </ol>
      <pre class="config" data-config></pre>
      ${c.routedIps ? html`<div class="banner info">${icon('info')}<div class="grow">${th('This client routes {ips}. On the device, enable IP forwarding ({cmd}) so the LAN behind it is reachable.', {
        ips: html`<code>${c.routedIps}</code>`,
        cmd: html`<code>sysctl -w net.ipv4.ip_forward=1</code>`,
      })}</div></div>` : ''}`,
    foot: html`${button({ label: t('Copy'), icon: 'copy', attrs: { 'data-copy-template': true } })}
      ${button({ label: t('Download template'), icon: 'download', variant: 'primary', href: `/api/clients/${c.id}/config`, attrs: { download: true, autofocus: true } })}`,
  });
  m.el.querySelector('[data-config]').textContent = text;
  m.el.querySelector('[data-copy-template]').addEventListener('click', () => copyText(text, t('Template copied')));
}

// ------------------------------------------------------------ action menu
/** Items for the "more" menu. onChange(client|null) is called after a successful action. */
export function clientMenuItems(c, { onChange, onDeleted, includeEdit = true } = {}) {
  const run = async (fn, okMsg) => {
    try {
      const res = await fn();
      toastResult(res, okMsg);
      onChange?.(res.client || null);
    } catch (err) {
      toast(err.message, 'error');
    }
  };
  const device = c.keyMode === 'device';
  const items = device
    ? [{ label: t('Config template'), icon: 'file', onClick: () => openConnect(c) }]
    : [
      { label: t('Connect device'), icon: 'qr', onClick: () => openConnect(c) },
      { label: t('Share link'), icon: 'link', onClick: () => openConnect(c, { focusShare: true }) },
    ];
  if (includeEdit) items.push({ label: t('Edit'), icon: 'edit', onClick: () => openClientForm(c, { onSaved: onChange }) });
  items.push(c.enabled
    ? { label: t('Disable'), icon: 'ban', onClick: () => run(() => post(`/api/clients/${c.id}/disable`), t('"{name}" disabled', { name: c.name })) }
    : { label: t('Enable'), icon: 'power', onClick: () => run(() => post(`/api/clients/${c.id}/enable`), t('"{name}" enabled', { name: c.name })) });
  if (c.quotaBytes) {
    items.push({ label: t('Reset data usage'), icon: 'gauge', onClick: () => run(() => post(`/api/clients/${c.id}/reset-usage`), t('Data usage reset')) });
  }
  items.push('sep');
  items.push({
    label: device ? t('Generate keys on server') : t('Rotate keys'),
    icon: 'key',
    onClick: async () => {
      const ok = await confirmDialog({
        title: device ? t('Generate keys for {name} on the server?', { name: c.name }) : t('Rotate keys for {name}?', { name: c.name }),
        message: device
          ? t('The server creates a new key pair and you get a QR code and full config. The key the device uses now stops working.')
          : t('New keys are generated and the current config stops working immediately. The device has to scan the new QR code.'),
        confirmLabel: device ? t('Generate keys') : t('Rotate keys'),
        danger: true,
      });
      if (ok) {
        await run(() => post(`/api/clients/${c.id}/rotate-keys`), device ? t('New keys generated. Set up the device with the new config') : t('Keys rotated. Reconnect the device with the new config'));
      }
    },
  });
  items.push({
    label: t('Delete'),
    icon: 'trash',
    danger: true,
    onClick: async () => {
      const ok = await confirmDialog({
        title: t('Delete {name}?', { name: c.name }),
        message: t('The device loses VPN access immediately and its address {address} is freed. Traffic history stays in analytics. This cannot be undone.', { address: c.address.split('/')[0] }),
        confirmLabel: t('Delete client'),
        danger: true,
      });
      if (!ok) return;
      try {
        const res = await del(`/api/clients/${c.id}`);
        toastResult(res, t('"{name}" deleted', { name: c.name }));
        onDeleted?.();
      } catch (err) {
        toast(err.message, 'error');
      }
    },
  });
  return items;
}

export async function toggleClient(c, enabled) {
  const res = await post(`/api/clients/${c.id}/${enabled ? 'enable' : 'disable'}`);
  toastResult(res, enabled ? t('"{name}" enabled', { name: c.name }) : t('"{name}" disabled', { name: c.name }));
  return res.client;
}

export const quotaText = (c) => (c.quotaBytes ? t('{used} of {total}', { used: fmtBytes(c.quotaUsed), total: fmtBytes(c.quotaBytes) }) : t('Unlimited'));
