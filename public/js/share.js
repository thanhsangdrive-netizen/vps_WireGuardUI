// Public page behind a share link: one tab per kind of device.
//   Phone / file: QR code, config download, copy, QR image.
//   Windows / macOS / Linux: a one-line command that installs WireGuard and connects.

import { html, icon, button, on, copyText, t, th, tServer, locale } from './ui.js';
import { commandPanel, detectComputerOs, COMPUTER_OS } from './setup-command.js';

const token = location.pathname.split('/').pop();
const card = document.getElementById('share');
const title = document.getElementById('title');
const subtitle = document.getElementById('subtitle');
const content = document.getElementById('content');
const isMobile = /android|iphone|ipad|ipod/i.test(navigator.userAgent);
const computer = detectComputerOs();

// The static text in share.html is English: replace it with the translation
document.title = t('Set up your VPN');
title.textContent = t('Loading…');
subtitle.textContent = t('VPN setup');

/** People are told when the VPN they are about to use is monitored (the admin can turn this off). */
function monitoringNotice(m) {
  if (!m) return '';
  const what = m.domains && m.connections
    ? t('the sites you visit (domain names only, not pages or content) and the addresses your device connects to, with the amount of data')
    : m.domains ? t('the sites you visit (domain names only, not pages or content)')
      : t('the addresses your device connects to, with the amount of data');
  return html`<div class="banner info share-monitor">${icon('eye')}<div class="grow small">
    <strong>${t('This VPN is monitored.')}</strong> ${t('While connected, it records {what}. Records are kept for {n} days.', { what, n: m.retentionDays })}
    ${m.text ? html`<div class="share-monitor-text">${m.text}</div>` : ''}</div></div>`;
}

const when = (ts) => new Date(ts).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' });
const clock = (ts) => new Date(ts).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
const api = (path, method = 'GET') => fetch(path, { method, headers: { 'X-Requested-With': 'wireguard-ui' } })
  .then(async (res) => {
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ? tServer(data.error) : t('This link is invalid or has expired'));
    return data;
  });

const TABS = [
  { key: 'phone', icon: 'qr', label: () => t('Phone or file') },
  { key: 'windows', icon: 'monitor', label: () => 'Windows' },
  { key: 'macos', icon: 'laptop', label: () => 'macOS' },
  { key: 'linux', icon: 'monitor', label: () => 'Linux' },
];

(async () => {
  let data;
  try {
    data = await api(`/api/share/${encodeURIComponent(token)}`);
  } catch (err) {
    title.textContent = t('Link unavailable');
    subtitle.textContent = '';
    content.innerHTML = String(html`<div class="empty">${icon('alert')}<div>${t('{error}. Ask your administrator for a new link.', { error: err.message })}</div></div>`);
    return;
  }

  document.title = `${data.name} · ${t('VPN setup')}`;
  title.textContent = data.name;
  subtitle.textContent = data.oneTime
    ? t('One-time link: works in this browser until {time}', { time: clock(data.expiresAt) })
    : t('Link valid until {time}', { time: when(data.expiresAt) });
  // Commands are wide: give the card more room on computers
  if (computer) card.classList.add('share-wide');

  const steps = html`<ol class="steps">
      <li><span>${th('Install the {app} app (App Store, Google Play, or wireguard.com).', { app: html`<strong>WireGuard</strong>` })}</span></li>
      <li><span>${isMobile
        ? t('Download the config below and open it with WireGuard, or scan the QR code from another screen.')
        : th('Open WireGuard on your phone, tap {plus} → {scan}. On a computer, download the config and import it.', { plus: html`<strong>+</strong>`, scan: html`<strong>${t('Scan from QR code')}</strong>` })}</span></li>
      <li><span>${t('Turn the tunnel on. Done!')}</span></li>
    </ol>`;
  const qr = html`<div class="qr-box share-qr"><img src="/api/share/${token}/qr.svg" alt="${t('WireGuard configuration QR code')}"></div>`;
  const actions = html`<div class="share-actions">
      ${button({ label: t('Download config'), icon: 'download', variant: 'primary', block: true, href: `/api/share/${token}/config`, attrs: { download: true } })}
      <div class="share-actions-row">
        ${button({ label: t('Copy config'), icon: 'copy', attrs: { 'data-copy-cfg': true } })}
        ${button({ label: t('Save QR image'), icon: 'qr', href: `/api/share/${token}/qr.png`, attrs: { download: true } })}
      </div>
    </div>`;

  content.innerHTML = String(html`
    <div class="connect-tabs" role="tablist" aria-label="${t('Device')}">
      ${TABS.map((x) => html`<button type="button" role="tab" id="st-${x.key}" data-tab="${x.key}" aria-controls="sp-${x.key}">${icon(x.icon)}${x.label()}${x.key === computer ? html`<span class="sr-only"> ${t('(this computer)')}</span>` : ''}</button>`)}
    </div>
    <div class="stack" role="tabpanel" id="sp-phone" aria-labelledby="st-phone" data-panel="phone" style="gap:16px" hidden>
      ${steps}
      ${isMobile ? html`${actions}${qr}` : html`${qr}${actions}`}
    </div>
    ${COMPUTER_OS.map((os) => html`<div role="tabpanel" id="sp-${os}" aria-labelledby="st-${os}" data-panel="${os}" hidden></div>`)}
    ${data.oneTime ? html`<div class="banner info">${icon('info')}<div class="grow small">${t('This link was opened once and now only works in this browser. Set up your device now: it stops working soon.')}</div></div>` : ''}
    ${monitoringNotice(data.monitoring)}
    <p class="muted small share-note">${icon('lock')}${t('Keep this page private. The code gives access to the VPN.')}</p>`);

  // ------------------------------------------------------------ tabs
  let tab = computer || 'phone';
  function select(key, { focus = false } = {}) {
    tab = key;
    for (const b of content.querySelectorAll('[data-tab]')) {
      const active = b.dataset.tab === key;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
      b.tabIndex = active ? 0 : -1;
      if (active && focus) b.focus();
    }
    for (const p of content.querySelectorAll('[data-panel]')) p.hidden = p.dataset.panel !== key;
    if (COMPUTER_OS.includes(key)) showCommand(key);
  }
  on(content, 'click', '[data-tab]', (e, b) => select(b.dataset.tab));
  on(content, 'click', '[data-go]', (e, b) => select(b.dataset.go, { focus: true }));
  content.querySelector('.connect-tabs').addEventListener('keydown', (e) => {
    const i = TABS.findIndex((x) => x.key === tab);
    const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : null;
    if (next === null) return;
    e.preventDefault();
    select(TABS[(next + TABS.length) % TABS.length].key, { focus: true });
  });

  // ------------------------------------------------------------ one command
  // One command works on any of the systems, once: it is made the first time a computer tab opens.
  let cmd = null;
  let loading = null;
  async function showCommand(os) {
    const panel = content.querySelector(`[data-panel="${os}"]`);
    if (!cmd) {
      panel.innerHTML = String(html`<div class="muted small" style="padding:18px 0">${t('Creating a one-time command…')}</div>`);
      try {
        loading = loading || api(`/api/share/${encodeURIComponent(token)}/connect-command`, 'POST');
        cmd = await loading;
      } catch (err) {
        loading = null;
        panel.innerHTML = String(html`<div class="banner critical">${icon('alert')}<div class="grow small">${err.message}</div>
          ${button({ label: t('Try again'), icon: 'refresh', size: 'sm', attrs: { 'data-cmd-retry': true } })}</div>`);
        panel.querySelector('[data-cmd-retry]').addEventListener('click', () => showCommand(os));
        return;
      }
      if (tab !== os) return;
    }
    panel.innerHTML = String(html`${commandPanel(os, cmd, {
      audience: 'user',
      hint: t('Works once, on one computer, until {time}.', { time: when(cmd.expiresAt) }),
    })}
      <p class="muted small" style="margin:14px 0 0">${th('Rather do it by hand? {link}', { link: html`<button type="button" class="lang-link inline" data-go="phone">${t('Download the config file')}</button>` })}</p>`);
  }
  on(content, 'click', '[data-cmd-copy]', (e, b) => copyText(cmd[b.dataset.cmdCopy], t('Command copied')));
  content.querySelector('[data-copy-cfg]').addEventListener('click', () => copyText(data.config, t('Config copied')));

  select(tab);
})();
