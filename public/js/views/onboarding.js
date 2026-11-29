// First-run setup guide: welcome → admin password → server address → first device →
// connect it (QR or one-line command, waiting until it really connects) → done.

import { get, post, put } from '../api.js';
import {
  html, icon, button, modal, t, th, toast, toastResult, busy, formData, showFormError, passwordInput, copyText, on,
  LANGS, lang, setLang,
} from '../ui.js';
import { commandPanel } from '../setup-command.js';

const DEVICES = [
  { key: 'phone', icon: 'qr', label: () => t('Phone or tablet') },
  { key: 'windows', icon: 'monitor', label: () => 'Windows' },
  { key: 'macos', icon: 'laptop', label: () => 'macOS' },
  { key: 'linux', icon: 'monitor', label: () => 'Linux' },
];

let isOpen = false;

export async function openOnboarding(app, { auto = false } = {}) {
  if (isOpen) return;
  isOpen = true;
  let ifaces;
  try {
    ifaces = await get('/api/interfaces');
  } catch (err) {
    isOpen = false;
    toast(err.message, 'error');
    return;
  }
  const iface = ifaces[0];
  const steps = [
    { key: 'welcome', label: t('Welcome') },
    ...(app.initialPassword && !app.user?.sso ? [{ key: 'password', label: t('Password') }] : []),
    { key: 'address', label: t('Server address') },
    { key: 'device', label: t('First device') },
    { key: 'connect', label: t('Connect') },
    { key: 'done', label: t('Done') },
  ];
  let i = 0;
  let client = null;
  let device = 'phone';
  let cmd = null;
  let connected = false;
  let poll = null;
  let finished = false;

  const m = modal({
    title: t('Quick setup'),
    wide: true,
    className: 'onboarding',
    closeOnBackdrop: false,
    body: '',
    foot: html`<span></span>`,
    onClose: () => {
      isOpen = false;
      clearInterval(poll);
      // Closing the guide that opened by itself means "not now": don't open it again on its own
      if (!finished && auto) put('/api/onboarding', { dismissed: true }).catch(() => {});
      app.changed();
    },
  });
  const bodyEl = m.el.querySelector('.modal-body');
  const footEl = m.el.querySelector('.modal-foot');

  const go = (n) => {
    clearInterval(poll);
    i = Math.max(0, Math.min(steps.length - 1, n));
    render();
  };
  const next = () => go(i + 1);
  const back = () => go(i - 1);

  function stepper() {
    return html`<ol class="ob-stepper" aria-label="${t('Setup steps')}">${steps.map((s, n) => html`
      <li class="${n < i ? 'done' : n === i ? 'current' : ''}" ${n === i ? html`aria-current="step"` : ''}>
        <span class="ob-dot">${n < i ? icon('check') : n + 1}</span><span class="ob-label">${s.label}</span></li>`)}</ol>`;
  }

  // ------------------------------------------------------------ steps
  const views = {
    welcome: () => html`<div class="ob-hero">
        <img src="/logo.svg" alt="" width="56" height="56" class="ob-logo">
        <h2>${t('Welcome! Let’s set up your VPN')}</h2>
        <p class="text-2">${t('It takes about two minutes: check the server address, add your first device and connect it.')}</p>
        <ul class="ob-overview">
          ${steps.slice(1, -1).map((s) => html`<li>${icon('check')}${s.label}</li>`)}
        </ul>
        <div class="muted small" role="group" aria-label="${t('Language')}">${t('Language')}: ${LANGS.map((l, n) => html`${n ? ' · ' : ''}${l.key === lang
          ? html`<span class="lang-current">${l.label}</span>`
          : html`<button type="button" class="lang-link" data-lang="${l.key}">${l.label}</button>`}`)}</div>
      </div>`,

    password: () => html`<form class="stack ob-form" data-form novalidate>
        <h3>${t('Change the admin password')}</h3>
        <p class="text-2">${t('You signed in with the password the installer generated. Choose your own so only you know it.')}</p>
        <div class="form-error" hidden></div>
        <div class="field"><label for="ob-cur">${t('Current password')}</label>${passwordInput('id="ob-cur" name="current" autocomplete="current-password" autofocus')}
          <div class="hint">${t('The one you just signed in with.')}</div></div>
        <div class="field"><label for="ob-new">${t('New password')}</label>${passwordInput('id="ob-new" name="password" autocomplete="new-password" minlength="8"')}
          <div class="hint">${t('At least 8 characters. A passphrase of 3 or 4 words is easiest.')}</div></div>
      </form>`,

    address: () => html`<form class="stack ob-form" data-form novalidate>
        <h3>${t('Where can devices reach this server?')}</h3>
        <p class="text-2">${t('Devices connect to this address. Use the server’s domain name or public IP address.')}</p>
        <div class="form-error" hidden></div>
        <div class="field"><label for="ob-host">${t('Public address (endpoint)')}</label>
          <div class="row"><input class="input mono" id="ob-host" name="host" value="${iface.host || location.hostname}" placeholder="vpn.example.com" autofocus>
            ${iface.host !== location.hostname ? button({ label: t('Use {host}', { host: location.hostname }), attrs: { 'data-use-host': true } }) : ''}</div></div>
        <div class="banner info">${icon('info')}<div class="grow small">${th('Open {port} in your cloud provider’s firewall (AWS, Google Cloud, Azure, Vultr, DigitalOcean…). Without it devices cannot connect.', { port: html`<strong>UDP ${iface.port}</strong>` })}</div></div>
        ${ifaces.length > 1 ? html`<div class="muted small">${t('This sets {iface}. Other networks are under Networks.', { iface: iface.iface })}</div>` : ''}
        ${iface.clients ? html`<div class="muted small">${t('Devices already set up must import their config again if you change the address.')}</div>` : ''}
      </form>`,

    device: () => html`<form class="stack ob-form" data-form novalidate>
        <h3>${t('Add your first device')}</h3>
        <p class="text-2">${t('Each phone, computer or router gets its own entry, so you can see it and switch it off separately.')}</p>
        <div class="form-error" hidden></div>
        <div class="field"><label for="ob-name">${t('Name')}</label>
          <input class="input" id="ob-name" name="name" maxlength="64" value="${client ? client.name : ''}" placeholder="${t('e.g. Lan’s iPhone')}" autofocus></div>
        <div class="field"><span class="label">${t('What kind of device?')}</span>
          <div class="kind-picker ob-devices" role="radiogroup" aria-label="${t('Device')}">
            ${DEVICES.map((d) => html`<label class="kind-option"><input type="radio" name="device" value="${d.key}" ${d.key === device ? 'checked' : ''}>
              <span class="kind-card">${icon(d.icon)}<strong>${d.label()}</strong></span></label>`)}
          </div></div>
      </form>`,

    connect: () => html`<div class="stack" style="gap:16px">
        <h3>${t('Connect {name}', { name: client.name })}</h3>
        <div data-connect-body>${device === 'phone' ? phoneView() : html`<div class="muted small">${t('Creating a one-time command…')}</div>`}</div>
        <div class="ob-wait ${connected ? 'ok' : ''}" data-wait aria-live="polite">${waitText()}</div>
        <div class="muted small">${th('Other device? {list}', { list: html`${DEVICES.filter((d) => d.key !== device).map((d, n) => html`${n ? ' · ' : ''}<button type="button" class="lang-link inline" data-device="${d.key}">${d.label()}</button>`)}` })}</div>
      </div>`,

    done: () => html`<div class="ob-hero">
        <span class="ob-done">${icon('check')}</span>
        <h2>${t('Your VPN is ready')}</h2>
        <p class="text-2">${connected
          ? t('{name} is connected. Here is what you can do next.', { name: client.name })
          : t('Connect {name} whenever you like from Clients. Here is what you can do next.', { name: client ? client.name : t('your device') })}</p>
        <div class="ob-next">
          <button type="button" class="ob-next-card" data-next="client">${icon('plus')}<strong>${t('Add another device')}</strong><span>${t('Phones, laptops, servers, routers')}</span></button>
          <button type="button" class="ob-next-card" data-next="2fa">${icon('shield')}<strong>${t('Turn on two-factor sign-in')}</strong><span>${t('A code from your phone at sign-in')}</span></button>
          <button type="button" class="ob-next-card" data-next="groups">${icon('dashboard')}<strong>${t('Organise into groups')}</strong><span>${t('People, machines, sites')}</span></button>
          <button type="button" class="ob-next-card" data-next="map">${icon('network')}<strong>${t('See the network map')}</strong><span>${t('Who is connected, live')}</span></button>
        </div>
      </div>`,
  };

  const feet = {
    welcome: () => html`${button({ label: t('Later'), variant: 'ghost', attrs: { 'data-close': true } })}<span class="grow"></span>
      ${button({ label: t('Start'), variant: 'primary', attrs: { 'data-next-step': true } })}`,
    password: () => html`${button({ label: t('Back'), icon: 'chevronLeft', variant: 'ghost', attrs: { 'data-back': true } })}<span class="grow"></span>
      ${button({ label: t('Skip'), attrs: { 'data-skip': true } })}
      ${button({ label: t('Change password'), variant: 'primary', attrs: { 'data-submit': true } })}`,
    address: () => html`${button({ label: t('Back'), icon: 'chevronLeft', variant: 'ghost', attrs: { 'data-back': true } })}<span class="grow"></span>
      ${button({ label: t('Save and continue'), variant: 'primary', attrs: { 'data-submit': true } })}`,
    device: () => html`${button({ label: t('Back'), icon: 'chevronLeft', variant: 'ghost', attrs: { 'data-back': true } })}<span class="grow"></span>
      ${button({ label: client ? t('Continue') : t('Create and continue'), variant: 'primary', attrs: { 'data-submit': true } })}`,
    connect: () => html`<span class="grow"></span>
      ${button({ label: connected ? t('Continue') : t('Skip, connect later'), variant: connected ? 'primary' : 'secondary', attrs: { 'data-next-step': true } })}`,
    done: () => html`<span class="grow"></span>${button({ label: t('Go to the dashboard'), variant: 'primary', attrs: { 'data-finish': true } })}`,
  };

  function phoneView() {
    return html`<div class="connect-layout">
        <div class="qr-box"><img src="/api/clients/${client.id}/qr.svg?v=${Date.now()}" alt="${t('QR code containing the WireGuard configuration for {name}', { name: client.name })}"></div>
        <ol class="steps">
          <li><span>${th('Install {app} from the App Store or Google Play.', { app: html`<strong>WireGuard</strong>` })}</span></li>
          <li><span>${th('Open it, tap {plus} → {scan} and point the camera at this code.', { plus: html`<strong>+</strong>`, scan: html`<strong>${t('Scan from QR code')}</strong>` })}</span></li>
          <li><span>${t('Turn the tunnel on. It shows up as online here within a few seconds.')}</span></li>
        </ol>
      </div>`;
  }

  function waitText() {
    return connected
      ? html`${icon('check')}<strong>${t('Connected!')}</strong> <span>${t('{name} is using the VPN.', { name: client.name })}</span>`
      : html`<span class="job-spinner" aria-hidden="true"></span><span>${t('Waiting for {name} to connect…', { name: client?.name || '' })}</span>`;
  }

  async function showCommand() {
    const box = bodyEl.querySelector('[data-connect-body]');
    try {
      cmd = cmd || await post(`/api/clients/${client.id}/connect-command`);
    } catch (err) {
      box.innerHTML = String(html`<div class="banner critical">${icon('alert')}<div class="grow small">${err.message}</div></div>`);
      return;
    }
    if (steps[i].key !== 'connect' || device === 'phone') return;
    box.innerHTML = String(commandPanel(device, cmd, {
      hint: t('Works once, on one computer, within {hours} hours.', { hours: Math.max(1, Math.round((cmd.expiresAt - Date.now()) / 3600000)) }),
    }));
  }

  function startWaiting() {
    clearInterval(poll);
    if (connected) return;
    poll = setInterval(async () => {
      try {
        const c = await get(`/api/clients/${client.id}`);
        if (c.online || c.lastHandshake) {
          connected = true;
          clearInterval(poll);
          const w = bodyEl.querySelector('[data-wait]');
          if (w) { w.classList.add('ok'); w.innerHTML = String(waitText()); }
          footEl.innerHTML = String(feet.connect());
          toast(t('{name} is connected', { name: client.name }));
        }
      } catch { /* try again */ }
    }, 2500);
  }

  // ------------------------------------------------------------ render + actions
  function render() {
    const s = steps[i];
    bodyEl.innerHTML = String(html`${stepper()}<div class="ob-step" data-step="${s.key}">${views[s.key]()}</div>`);
    footEl.innerHTML = String(feet[s.key]());
    bodyEl.scrollTop = 0;
    (bodyEl.querySelector('[autofocus]') || footEl.querySelector('.btn.primary'))?.focus();
    if (s.key === 'connect') {
      if (device !== 'phone') showCommand();
      startWaiting();
    }
    if (s.key === 'done' && !finished) {
      finished = true;
      put('/api/onboarding', { done: true }).catch(() => {});
    }
  }

  async function submit(btn) {
    const s = steps[i].key;
    const form = bodyEl.querySelector('[data-form]');
    const d = form ? formData(form) : {};
    try {
      if (s === 'password') {
        await busy(btn, () => post('/api/auth/password', d));
        app.initialPassword = false;
        app.refreshStatus();
        toast(t('Password changed. Other sessions were signed out'));
      } else if (s === 'address') {
        const host = String(d.host || '').trim();
        if (!host) throw Object.assign(new Error(t('Enter the domain name or IP address of this server')), { field: 'host' });
        if (host !== iface.host) {
          const res = await busy(btn, () => put(`/api/interfaces/${iface.id}`, { host }));
          iface.host = host;
          toastResult(res, t('Address saved'));
          app.refreshStatus();
        }
      } else if (s === 'device') {
        const name = String(d.name || '').trim();
        if (!name) throw Object.assign(new Error(t('Give the device a name')), { field: 'name' });
        device = d.device || 'phone';
        if (!client) {
          const res = await busy(btn, () => post('/api/clients', { name, interfaceId: iface.id }));
          client = res.client;
        } else if (name !== client.name) {
          client = (await busy(btn, () => put(`/api/clients/${client.id}`, { name }))).client;
        }
      }
      next();
    } catch (err) {
      if (form) showFormError(form, err);
      else toast(err.message, 'error');
    }
  }

  on(m.el, 'click', '[data-next-step]', () => next());
  on(m.el, 'click', '[data-back]', () => back());
  on(m.el, 'click', '[data-skip]', () => next());
  on(m.el, 'click', '[data-submit]', (e, b) => submit(b));
  on(m.el, 'submit', '[data-form]', (e) => { e.preventDefault(); submit(footEl.querySelector('[data-submit]')); });
  on(m.el, 'click', '[data-lang]', (e, b) => setLang(b.dataset.lang));
  on(m.el, 'click', '[data-use-host]', () => {
    const input = bodyEl.querySelector('[name=host]');
    input.value = location.hostname;
    input.focus();
  });
  on(m.el, 'click', '[data-device]', (e, b) => {
    device = b.dataset.device;
    render();
  });
  on(m.el, 'click', '[data-cmd-copy]', (e, b) => copyText(cmd[b.dataset.cmdCopy], t('Command copied')));
  on(m.el, 'click', '[data-finish]', () => {
    m.close();
    location.hash = '#/dashboard';
  });
  on(m.el, 'click', '[data-next]', (e, b) => {
    const where = b.dataset.next;
    m.close();
    if (where === 'client') app.newClient();
    else location.hash = { '2fa': '#/settings?section=account', groups: '#/groups', map: '#/networks/map' }[where];
  });

  render();
}
