import { get, post, put, onUnauthorized } from './api.js';
import {
  html, icon, button, $, on, toast, closeMenus, hideTooltip, confirmDialog, showMenu, modal, modalOpen, initials,
  t, th, tServer, lang, LANGS, setLang,
} from './ui.js';
import * as dashboard from './views/dashboard.js';
import * as clients from './views/clients.js';
import * as clientDetail from './views/client.js';
import * as groups from './views/groups.js';
import * as network from './views/network.js';
import * as networks from './views/networks.js';
import * as networkDetail from './views/network-detail.js';
import * as analytics from './views/analytics.js';
import * as monitor from './views/monitor.js';
import * as settings from './views/settings.js';
import * as login from './views/login.js';
import { openClientForm } from './views/client-actions.js';
import { openOnboarding } from './views/onboarding.js';
import { initPwa, canInstall, installApp } from './pwa.js';

const root = document.getElementById('root');

export const app = {
  user: null,
  demo: false,
  initialPassword: false,
  status: null,
  statusListeners: new Set(),
  /** A view may set this to a function returning true while it has unsaved changes. */
  isDirty: null,
  async refreshStatus() {
    try {
      app.status = await get('/api/status');
      renderChrome();
      app.statusListeners.forEach((fn) => fn(app.status));
    } catch { /* handled by 401 listener */ }
    return app.status;
  },
  /** Tell views that data changed elsewhere (e.g. a client was created from the palette). */
  changed() {
    window.dispatchEvent(new Event('app:changed'));
  },
  newClient() {
    openClientForm(null, { onSaved: () => app.changed() });
  },
};

const ROUTES = [
  { re: /^\/dashboard$/, view: dashboard, nav: 'dashboard' },
  { re: /^\/clients$/, view: clients, nav: 'clients' },
  { re: /^\/clients\/(\d+)$/, view: clientDetail, nav: 'clients', params: ['id'] },
  { re: /^\/groups$/, view: groups, nav: 'clients' },
  { re: /^\/networks$/, view: networks, nav: 'networks' },
  { re: /^\/networks\/map$/, view: network, nav: 'networks' },
  { re: /^\/networks\/(\d+)$/, view: networkDetail, nav: 'networks', params: ['id'] },
  { re: /^\/network$/, redirect: () => '#/networks/map' },
  { re: /^\/analytics$/, view: analytics, nav: 'analytics' },
  // Activity moved into Monitoring (connections and the audit log are tabs there)
  { re: /^\/activity$/, redirect: (q) => `#/monitor?tab=${q.tab === 'log' ? 'log' : 'connections'}${q.client ? `&client=${encodeURIComponent(q.client)}` : ''}${q.type ? `&type=${encodeURIComponent(q.type)}` : ''}` },
  { re: /^\/monitor$/, view: monitor, nav: 'monitor' },
  {
    re: /^\/settings$/, view: settings, nav: 'settings',
    // Networks used to live under Settings → Interfaces: keep old links working
    redirect: (q) => {
      if (q.iface) return `#/networks/${encodeURIComponent(q.iface)}?tab=settings`;
      if (q.section !== 'interfaces') return null;
      return q.add === '1' ? '#/networks?add=1' : q.import === '1' ? '#/networks?import=1' : '#/networks';
    },
  },
];

const NAV = [
  { key: 'dashboard', label: t('Dashboard'), icon: 'dashboard', keys: 'g d' },
  { key: 'clients', label: t('Clients'), icon: 'clients', keys: 'g c' },
  { key: 'networks', label: t('Networks'), icon: 'network', keys: 'g n' },
  { key: 'analytics', label: t('Analytics'), icon: 'analytics', keys: 'g a' },
  { key: 'monitor', label: t('Monitoring'), icon: 'eye', keys: 'g l' },
  { key: 'settings', label: t('Settings'), icon: 'settings', keys: 'g s' },
];

const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const MOD = isMac ? '⌘' : 'Ctrl';

// ------------------------------------------------------------------ theme
const THEMES = [
  { key: 'system', label: t('System'), icon: 'monitor' },
  { key: 'light', label: t('Light'), icon: 'sun' },
  { key: 'dark', label: t('Dark'), icon: 'moon' },
];
function getTheme() {
  try { return localStorage.getItem('wgui-theme') || 'system'; } catch { return 'system'; }
}
function applyTheme(t) {
  if (t === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t);
  try { localStorage.setItem('wgui-theme', t); } catch { /* private mode */ }
  // Browser / installed-app title bar follows the chosen theme (index.html has one tag per scheme)
  const bar = t === 'dark' ? '#0d0d0d' : t === 'light' ? '#f3f3f0' : null;
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => { m.content = bar || (m.media.includes('dark') ? '#0d0d0d' : '#f3f3f0'); });
  window.dispatchEvent(new Event('resize')); // charts re-read colours
}
applyTheme(getTheme());

// ------------------------------------------------------------------ shell
let cleanup = null;
let navSeq = 0;
let settledSeq = 0; // the newest navigation whose page has finished loading
let shellReady = false;
let statusTimer = null;

function renderShell() {
  root.innerHTML = String(html`
    <button type="button" class="skip-link" data-skip>${t('Skip to content')}</button>
    <div class="app">
      <aside class="sidebar">
        <a class="brand" href="#/dashboard" aria-label="${t('WireGuard UI home')}">
          <img class="brand-logo" src="/logo.svg" alt="" width="34" height="34">
          <span><div class="brand-name">WireGuard UI</div><div class="brand-sub">${t('VPN server manager')}</div></span>
        </a>
        <button type="button" class="search-trigger" data-palette>
          ${icon('search')}<span class="grow">${t('Search…')}</span><kbd>${MOD} K</kbd>
        </button>
        <nav class="nav" aria-label="${t('Main')}">
          ${NAV.map((n) => html`<a href="#/${n.key}" data-nav="${n.key}">${icon(n.icon)}<span>${n.label}</span>${n.key === 'clients' ? html`<span class="badge" data-online-badge hidden></span>` : ''}${n.key === 'settings'
            ? html`<span class="nav-dot" data-update-dot hidden><span class="sr-only" data-update-dot-label></span></span>` : ''}</a>`)}
        </nav>
        <div class="sidebar-foot">
          <a class="server-pill" href="#/networks" data-server-pill><span class="dot"></span><span>${t('Connecting…')}</span></a>
          <button type="button" class="user-btn" data-user-menu aria-label="${t('Account menu')}">
            <span class="avatar sm">${initials(app.user.username)}</span>
            <span class="grow"><span class="user-name">${app.user.username}</span><span class="user-role">${t('Administrator')}</span></span>
            ${icon('chevronDown')}
          </button>
        </div>
      </aside>
      <div class="main">
        <header class="topbar">
          <div class="topbar-title"><div class="crumbs" data-crumbs></div><h1 data-title></h1><p class="page-desc" data-desc></p></div>
          <div class="topbar-actions">
            <span class="row" data-actions></span>
            ${button({ label: t('Search'), icon: 'search', variant: 'ghost', iconOnly: true, cls: 'mobile-only', attrs: { 'data-palette': true } })}
            ${button({ label: t('Account menu'), content: html`<span class="avatar sm">${initials(app.user.username)}</span>`, variant: 'ghost', iconOnly: true, cls: 'mobile-only avatar-btn', attrs: { 'data-user-menu': true } })}
          </div>
        </header>
        <div class="banners" data-banners></div>
        <main class="content" id="view" tabindex="-1"></main>
      </div>
    </div>`);
  shellReady = true;

  const topbar = $('.topbar');
  window.addEventListener('scroll', () => topbar.classList.toggle('scrolled', window.scrollY > 4), { passive: true });
  $('[data-skip]').addEventListener('click', () => $('#view').focus());
  on(root, 'click', '[data-palette]', () => openPalette());
  on(root, 'click', '[data-user-menu]', (e, b) => openUserMenu(b));
  on($('[data-banners]'), 'click', '[data-banner-action]', bannerAction);
}

function openUserMenu(anchor) {
  const theme = getTheme();
  showMenu(anchor, [
    { header: t('Signed in as {name}', { name: app.user.username }) },
    { label: t('Account & security'), icon: 'lock', onClick: () => { location.hash = '#/settings?section=account'; } },
    { label: t('Setup guide'), icon: 'zap', onClick: () => openOnboarding(app) },
    ...(canInstall() ? [{ label: t('Install app'), icon: 'download', onClick: installApp }] : []),
    { label: t('Keyboard shortcuts'), icon: 'keyboard', hint: '?', onClick: showShortcuts },
    { label: t('Command palette'), icon: 'command', hint: `${MOD} K`, onClick: () => openPalette() },
    'sep',
    { header: t('Theme') },
    ...THEMES.map((x) => ({ label: x.label, icon: x.icon, checked: x.key === theme, onClick: () => applyTheme(x.key) })),
    'sep',
    { header: t('Language') },
    ...LANGS.map((l) => ({ label: l.label, icon: 'globe', checked: l.key === lang, onClick: () => setLang(l.key) })),
    'sep',
    { label: t('Sign out'), icon: 'logout', onClick: signOut },
  ], { align: anchor.closest('.sidebar') ? 'start' : 'end' });
}

async function signOut() {
  await post('/api/auth/logout').catch(() => {});
  app.user = null;
  showLogin();
}

function renderChrome() {
  if (!shellReady || !app.status) return;
  const s = app.status;
  const pill = $('[data-server-pill]');
  const ifs = s.interfaces;
  const upCount = ifs.filter((i) => i.up).length;
  const allUp = upCount === ifs.length;
  const label = ifs.length === 1
    ? th(allUp ? '{name} running' : '{name} down', { name: html`<strong>${ifs[0].name}</strong>` })
    : th('{count} networks up', { count: html`<strong>${upCount}/${ifs.length}</strong>` });
  pill.innerHTML = String(html`<span class="dot ${allUp ? 'online' : 'critical'}"></span>
    <span class="grow">${label}${s.mock ? ` · ${t('demo')}` : ''}</span><span class="muted">v${s.version}</span>`);
  const badge = $('[data-online-badge]');
  badge.hidden = !s.clients.online;
  badge.className = 'badge good';
  badge.textContent = t('{n} online', { n: s.clients.online });
  const u = s.updates || {};
  const dot = $('[data-update-dot]');
  dot.hidden = !(u.available || u.rebootRequired);
  $('[data-update-dot-label]').textContent = u.available ? t('WireGuard update available') : t('Restart required');
  dot.title = u.available ? t('A WireGuard update is available') : t('The server needs a restart to finish updates');
  renderBanners();
}

function renderBanners() {
  const s = app.status;
  const out = [];
  if (s.mock) {
    out.push(html`<div class="banner info">${icon('info')}<div class="grow">${s.demo
      ? t('Demo mode: WireGuard is simulated and sample traffic is generated. Nothing on this machine is changed.')
      : t('Mock mode: WireGuard tools are not available on this system, so changes are not applied. Run the installer on a Linux server.')}</div></div>`);
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  if (location.protocol === 'http:' && !local && !s.mock) {
    out.push(html`<div class="banner critical">${icon('lock')}<div class="grow"><strong>${t('This connection is not encrypted.')}</strong>
      ${th('Your password and client keys travel in plain text. Re-run the installer without {insecure}, or with {domain} for a trusted certificate.', { insecure: html`<code>--insecure-http</code>`, domain: html`<code>--domain</code>` })}</div></div>`);
  }
  const multi = s.interfaces.length > 1;
  for (const i of s.interfaces) {
    if (!i.host) {
      const head = multi ? t("Set your server's public address for {name}.", { name: i.name }) : t("Set your server's public address.");
      out.push(html`<div class="banner warning">${icon('alert')}<div class="grow"><strong>${head}</strong> ${t('Client configs need it to connect.')}</div>
        ${button({ label: t('Use {host}', { host: location.hostname }), size: 'sm', attrs: { 'data-banner-action': 'use-host', 'data-iface': i.id } })}
        ${button({ label: t('Open {name}', { name: i.name }), size: 'sm', variant: 'ghost', href: `#/networks/${i.id}?tab=settings` })}</div>`);
    }
    if (!s.mock && !i.up) {
      out.push(html`<div class="banner critical">${icon('alert')}<div class="grow"><strong>${t('The WireGuard interface {name} is down.', { name: i.name })}</strong> ${i.lastError ? tServer(i.lastError) : ''}</div>
        ${button({ label: t('Restart'), icon: 'refresh', size: 'sm', attrs: { 'data-banner-action': 'restart', 'data-iface': i.id } })}</div>`);
    } else if (i.lastError) {
      out.push(html`<div class="banner critical">${icon('alert')}<div class="grow"><strong>${t('{name} reported an error:', { name: i.name })}</strong> ${tServer(i.lastError)}</div>
        ${button({ label: t('Retry'), icon: 'refresh', size: 'sm', attrs: { 'data-banner-action': 'restart', 'data-iface': i.id } })}</div>`);
    }
  }
  if (app.initialPassword && !s.demo) {
    out.push(html`<div class="banner warning">${icon('lock')}<div class="grow">${t('You are still using the generated admin password.')}</div>
      ${button({ label: t('Change password'), size: 'sm', href: '#/settings?section=account' })}</div>`);
  }
  $('[data-banners]').innerHTML = String(html`${out}`);
}

async function bannerAction(e, btn) {
  const action = btn.dataset.bannerAction;
  const iface = app.status.interfaces.find((i) => String(i.id) === btn.dataset.iface) || app.status.interfaces[0];
  btn.disabled = true;
  try {
    if (action === 'use-host') {
      const ok = await confirmDialog({
        title: t('Use this address as the endpoint?'),
        message: t('Clients of {name} will connect to {address}. Make sure that address reaches this server from the internet.', { name: iface.name, address: `${location.hostname}:${iface.port}` }),
        confirmLabel: t('Use address'),
      });
      if (!ok) return;
      await put(`/api/interfaces/${iface.id}`, { host: location.hostname });
      toast(t('Endpoint saved'));
    } else if (action === 'restart') {
      await post(`/api/interfaces/${iface.id}/restart`);
      toast(t('{name} restarted', { name: iface.name }));
    }
    await app.refreshStatus();
    app.changed();
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

/** Views call this to set the page header. */
export function setHeader({ title, description = '', crumbs = null, actions = '' }) {
  $('[data-title]').textContent = title;
  document.title = title ? `${title} · WireGuard UI` : 'WireGuard UI';
  $('[data-desc]').textContent = description;
  $('[data-desc]').hidden = !description;
  $('[data-crumbs]').innerHTML = crumbs ? String(crumbs) : '';
  $('[data-crumbs]').hidden = !crumbs;
  $('[data-actions]').innerHTML = String(actions);
}

// --------------------------------------------------------- command palette
let paletteOpen = false;

async function openPalette(initial = '') {
  if (paletteOpen || !app.user) return;
  paletteOpen = true;
  const base = [
    ...NAV.map((n) => ({ group: 'Pages', label: n.label, icon: n.icon, hint: n.keys, run: () => { location.hash = `#/${n.key}`; } })),
    { group: 'Actions', label: t('New client'), icon: 'plus', hint: 'n', run: () => app.newClient() },
    { group: 'Pages', label: t('Groups'), icon: 'dashboard', run: () => { location.hash = '#/groups'; } },
    { group: 'Pages', label: t('Network map'), icon: 'network', hint: 'g m', run: () => { location.hash = '#/networks/map'; } },
    { group: 'Actions', label: t('Add network (interface)'), icon: 'server', run: () => { location.hash = '#/networks?add=1'; } },
    { group: 'Actions', label: t('Import WireGuard config'), icon: 'upload', run: () => { location.hash = '#/networks?import=1'; } },
    { group: 'Actions', label: t('Download backup'), icon: 'download', run: () => { location.href = '/api/backup'; } },
    { group: 'Actions', label: t('Change password'), icon: 'lock', run: () => { location.hash = '#/settings?section=account'; } },
    { group: 'Actions', label: t('Check for WireGuard updates'), icon: 'refresh', run: () => { location.hash = '#/settings?section=updates&check=1'; } },
    ...THEMES.map((x) => ({ group: 'Actions', label: t('Theme: {name}', { name: x.label }), icon: x.icon, run: () => applyTheme(x.key) })),
    ...LANGS.filter((l) => l.key !== lang).map((l) => ({ group: 'Actions', label: t('Language: {name}', { name: l.label }), icon: 'globe', run: () => setLang(l.key) })),
    { group: 'Actions', label: t('Setup guide'), icon: 'zap', run: () => openOnboarding(app) },
    ...(canInstall() ? [{ group: 'Actions', label: t('Install app'), icon: 'download', run: installApp }] : []),
    { group: 'Actions', label: t('Keyboard shortcuts'), icon: 'keyboard', hint: '?', run: showShortcuts },
    { group: 'Actions', label: t('Sign out'), icon: 'logout', run: signOut },
  ];
  const m = modal({
    title: t('Command palette'),
    bare: true,
    className: 'palette',
    body: html`<div class="palette-search">${icon('search')}<input class="palette-input" placeholder="${t('Search clients, pages and actions…')}" aria-label="${t('Search')}" autocomplete="off" spellcheck="false" autofocus><kbd>Esc</kbd></div>
      <div class="palette-list" role="listbox" aria-label="${t('Results')}"></div>`,
    onClose: () => { paletteOpen = false; },
  });
  const input = m.el.querySelector('input');
  const listEl = m.el.querySelector('.palette-list');
  input.value = initial;
  let items = base;
  let results = [];
  let active = 0;

  get('/api/clients').then((cl) => {
    items = [
      ...base,
      ...cl.map((c) => ({
        group: 'Clients',
        label: c.name,
        sub: `${c.address.split('/')[0]}${c.interfaceName ? ` · ${c.interfaceName}` : ''}${c.online ? ` · ${t('online')}` : ''}`,
        icon: c.routedIps ? 'router' : 'laptop',
        keywords: `${c.note} ${c.address} ${c.routedIps || ''} ${c.publicKey}`,
        dot: c.online ? 'online' : '',
        run: () => { location.hash = `#/clients/${c.id}`; },
      })),
    ];
    render();
  }).catch(() => {});

  function score(it, q) {
    if (!q) return it.group === 'Clients' ? 0 : 1;
    const label = it.label.toLowerCase();
    if (label.startsWith(q)) return 4;
    if (label.split(/\s+/).some((w) => w.startsWith(q))) return 3;
    if (label.includes(q)) return 2;
    if (`${it.sub || ''} ${it.keywords || ''}`.toLowerCase().includes(q)) return 1;
    return 0;
  }

  function render() {
    const q = input.value.trim().toLowerCase();
    results = items
      .map((it) => ({ it, s: score(it, q) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 40)
      .map((x) => x.it);
    if (!q) results = results.filter((x) => x.group !== 'Clients').concat(items.filter((x) => x.group === 'Clients').slice(0, 6));
    active = Math.min(active, Math.max(0, results.length - 1));
    if (!results.length) {
      listEl.innerHTML = String(html`<div class="palette-empty">${t('No results for “{query}”', { query: input.value })}</div>`);
      return;
    }
    let lastGroup = null;
    listEl.innerHTML = results.map((it, i) => {
      const header = it.group !== lastGroup ? String(html`<div class="palette-group">${t(it.group)}</div>`) : '';
      lastGroup = it.group;
      return header + String(html`<div class="palette-item ${i === active ? 'active' : ''}" role="option" aria-selected="${i === active}" data-i="${i}">
        <span class="palette-icon">${icon(it.icon)}${it.dot ? html`<span class="dot ${it.dot}"></span>` : ''}</span>
        <span class="grow"><span class="palette-label">${it.label}</span>${it.sub ? html`<span class="palette-sub">${it.sub}</span>` : ''}</span>
        ${it.hint ? html`<kbd>${it.hint}</kbd>` : ''}</div>`);
    }).join('');
    listEl.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  }

  function runActive(i = active) {
    const it = results[i];
    if (!it) return;
    m.close();
    it.run();
  }

  input.addEventListener('input', () => { active = 0; render(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % Math.max(1, results.length); render(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); active = (active - 1 + results.length) % Math.max(1, results.length); render(); }
    if (e.key === 'Enter') { e.preventDefault(); runActive(); }
  });
  listEl.addEventListener('mousemove', (e) => {
    const row = e.target.closest('[data-i]');
    if (row && Number(row.dataset.i) !== active) { active = Number(row.dataset.i); render(); }
  });
  listEl.addEventListener('click', (e) => {
    const row = e.target.closest('[data-i]');
    if (row) runActive(Number(row.dataset.i));
  });
  render();
}

// -------------------------------------------------------------- shortcuts
function showShortcuts() {
  const rows = [
    [`${MOD} K`, t('Open the command palette')],
    ['/', t('Search on this page')],
    ['n', t('New client')],
    ...NAV.map((n) => [n.keys, t('Go to {page}', { page: n.label })]),
    ['g m', t('Go to {page}', { page: t('Network map') })],
    ['?', t('Show this list')],
    ['Esc', t('Close dialogs and menus')],
  ];
  modal({
    title: t('Keyboard shortcuts'),
    body: html`<table class="table shortcuts"><tbody>${rows.map(([k, d]) => html`<tr><td>${k.split(' ').map((x) => html`<kbd>${x}</kbd> `)}</td><td>${d}</td></tr>`)}</tbody></table>`,
  });
}

let pendingG = 0;
document.addEventListener('keydown', (e) => {
  if (!app.user || !shellReady) return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (!modalOpen()) openPalette();
    return;
  }
  const t = e.target;
  const typing = t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
  if (typing || e.metaKey || e.ctrlKey || e.altKey || modalOpen()) return;
  if (pendingG && Date.now() - pendingG < 1200) {
    pendingG = 0;
    const nav = NAV.find((n) => n.keys === `g ${e.key}`);
    if (nav) { e.preventDefault(); location.hash = `#/${nav.key}`; }
    else if (e.key === 'm') { e.preventDefault(); location.hash = '#/networks/map'; }
    return;
  }
  if (e.key === 'g') { pendingG = Date.now(); return; }
  if (e.key === '?') { e.preventDefault(); showShortcuts(); return; }
  if (e.key === 'n') { e.preventDefault(); app.newClient(); return; }
  if (e.key === '/') {
    e.preventDefault();
    const search = document.querySelector('#view [data-search]');
    if (search) search.focus();
    else openPalette();
  }
});

// ----------------------------------------------------------------- router
function parseHash() {
  const h = location.hash.replace(/^#/, '') || '/dashboard';
  const [path, qs] = h.split('?');
  return { path, query: Object.fromEntries(new URLSearchParams(qs || '')) };
}

let currentHash = location.hash;

async function route() {
  if (!app.user) return;
  // Unsaved changes on the current page?
  if (app.isDirty && app.isDirty() && location.hash !== currentHash) {
    const target = location.hash;
    history.replaceState(null, '', currentHash || '#/dashboard');
    const leave = await confirmDialog({
      title: t('Discard unsaved changes?'),
      message: t('You changed settings on this page without saving them.'),
      confirmLabel: t('Discard changes'),
      danger: true,
    });
    if (!leave) return;
    app.isDirty = null;
    history.replaceState(null, '', target);
  }
  currentHash = location.hash;
  const { path, query } = parseHash();
  const match = ROUTES.map((r) => ({ r, m: r.re.exec(path) })).find((x) => x.m);
  if (!match) {
    location.hash = '#/dashboard';
    return;
  }
  const to = match.r.redirect?.(query);
  if (to) {
    history.replaceState(null, '', to);
    currentHash = location.hash;
    route();
    return;
  }
  if (!shellReady) renderShell();
  if (cleanup) { try { cleanup(); } catch { /* ignore */ } cleanup = null; }
  app.isDirty = null;
  closeMenus();
  hideTooltip();
  for (const a of document.querySelectorAll('[data-nav]')) {
    const active = a.dataset.nav === match.r.nav;
    a.classList.toggle('active', active);
    if (active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  const params = {};
  (match.r.params || []).forEach((k, i) => { params[k] = match.m[i + 1]; });
  // A page can still be loading when the user moves on. So each page draws into its own box:
  // one that finishes late draws into a box that is no longer shown, and its header is ignored,
  // instead of drawing over the newer page (which then failed on its missing elements).
  const view = $('#view');
  const page = document.createElement('div');
  page.className = 'view-root';
  page.innerHTML = '<div class="skeleton" style="height:120px"></div><div class="skeleton" style="height:320px"></div>';
  view.replaceChildren(page);
  setHeader({ title: '' });
  const seq = ++navSeq;
  const pageHeader = (opts) => { if (seq === navSeq) setHeader(opts); };
  // Its late cleanup must not replace the newer page's one, or its listeners stay attached twice.
  // It may still have wired itself to the newer page's header, so a settled newer page is drawn again.
  const stale = () => {
    if (seq === navSeq) return false;
    if (settledSeq === navSeq) route();
    return true;
  };
  try {
    const done = (await match.r.view.mount({ root: page, params, query, app, setHeader: pageHeader })) || null;
    if (seq !== navSeq) { try { done?.(); } catch { /* ignore */ } }
    if (stale()) return;
    cleanup = done;
    settledSeq = seq;
  } catch (err) {
    if (stale()) return;
    settledSeq = seq;
    if (err.status === 401) return;
    const notFound = err.status === 404;
    page.innerHTML = String(html`<div class="card"><div class="empty">${icon('alert')}
      <h3>${notFound ? t('Not found') : t('Something went wrong')}</h3><div>${err.message}</div>
      <div class="empty-actions">
        ${notFound ? '' : button({ label: t('Try again'), icon: 'refresh', attrs: { 'data-retry': true } })}
        ${button({ label: t('Go to dashboard'), variant: 'ghost', href: '#/dashboard' })}</div></div></div>`);
    page.querySelector('[data-retry]')?.addEventListener('click', route);
  }
}

window.addEventListener('beforeunload', (e) => {
  if (app.isDirty && app.isDirty()) {
    e.preventDefault();
    e.returnValue = '';
  }
});

// ------------------------------------------------------------------ auth
function showLogin() {
  if (cleanup) { try { cleanup(); } catch { /* ignore */ } cleanup = null; }
  clearInterval(statusTimer);
  shellReady = false;
  document.title = `${t('Sign in')} · WireGuard UI`;
  login.mount({ root, demo: app.demo, onSuccess: start });
}

async function start(user) {
  app.user = user;
  const me = await get('/api/auth/me').catch(() => ({}));
  if (me.user) app.user = me.user;
  app.initialPassword = !!me.initialPassword;
  renderShell();
  await app.refreshStatus();
  clearInterval(statusTimer);
  statusTimer = setInterval(() => { if (!document.hidden) app.refreshStatus(); }, 15000);
  currentHash = location.hash;
  route();
  // Fresh install: the setup guide opens by itself
  get('/api/onboarding').then((o) => { if (o.autoOpen && app.user) openOnboarding(app, { auto: true }); }).catch(() => {});
}

onUnauthorized(() => {
  if (!app.user) return;
  app.user = null;
  toast(t('Your session ended. Please sign in again.'), 'warning');
  showLogin();
});

window.addEventListener('hashchange', route);
initPwa();

(async function boot() {
  try {
    const me = await get('/api/auth/me');
    app.demo = !!me.demo;
    if (me.user) await start(me.user);
    else showLogin();
  } catch (err) {
    root.innerHTML = String(html`<div class="login-page"><div class="card login-card"><div class="empty">${icon('alert')}<h3>${t('Cannot reach WireGuard UI')}</h3><div>${err.message}</div>
      <div class="empty-actions">${button({ label: t('Try again'), icon: 'refresh', attrs: { 'data-reload': true } })}</div></div></div></div>`);
    root.querySelector('[data-reload]').addEventListener('click', () => location.reload());
  }
})();
