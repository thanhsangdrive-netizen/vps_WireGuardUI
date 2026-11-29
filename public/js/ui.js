// Shared UI helpers: escaped HTML templating, icons, formatting, modals, toasts, tooltips.

import { t, tServer, locale } from './i18n.js';

// ------------------------------------------------------------------ html
class Raw {
  constructor(s) { this.s = s; }
  toString() { return this.s; }
}
export const raw = (s) => new Raw(String(s));

export function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderValue(v) {
  if (v === null || v === undefined || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(renderValue).join('');
  return esc(v);
}

/** Tagged template: interpolations are escaped unless wrapped in raw()/html``. */
export function html(strings, ...values) {
  let out = strings[0];
  values.forEach((v, i) => { out += renderValue(v) + strings[i + 1]; });
  return new Raw(out);
}

// ------------------------------------------------------------------ i18n
export { t, tServer, lang, locale, LANGS, setLang } from './i18n.js';

/**
 * Translate a sentence that contains markup. The translated text is escaped;
 * {placeholders} are filled with html`` fragments (or plain values, escaped).
 *   th('Tap {plus} then {scan}.', { plus: html`<strong>+</strong>`, scan: html`<strong>${t('Scan from QR code')}</strong>` })
 */
export function th(str, vars = {}) {
  return new Raw(esc(t(str)).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? renderValue(vars[k]) : m)));
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** Delegated event listener. */
export function on(root, type, selector, handler) {
  const fn = (e) => {
    const target = e.target.closest(selector);
    if (target && root.contains(target)) handler(e, target);
  };
  root.addEventListener(type, fn);
  return () => root.removeEventListener(type, fn);
}

// ----------------------------------------------------------------- icons
const ICONS = {
  dashboard: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  clients: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.4 3.4-5.5 6.5-5.5s5.7 2.1 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8"/><path d="M18 14.8c1.9.7 3.1 2.6 3.5 5.2"/>',
  analytics: '<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/>',
  activity: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  settings: '<path d="M4 6h9"/><path d="M19 6h1"/><circle cx="16" cy="6" r="2.5"/><path d="M4 12h2"/><path d="M12 12h8"/><circle cx="9" cy="12" r="2.5"/><path d="M4 18h11"/><circle cx="18" cy="18" r="2.5"/>',
  shield: '<path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6l7-3z"/><path d="M9 12l2 2 4-4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  download: '<path d="M12 4v11"/><path d="M7 10l5 5 5-5"/><path d="M5 20h14"/>',
  upload: '<path d="M12 15V4"/><path d="M7 9l5-5 5 5"/><path d="M5 20h14"/>',
  qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3z"/><path d="M21 14v.01"/><path d="M14 21h.01"/><path d="M17 21h4v-4"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  edit: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/>',
  trash: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v5M14 11v5"/>',
  power: '<path d="M12 3v9"/><path d="M6.3 6.3a8 8 0 1 0 11.4 0"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9"/><path d="M17 6l3 3"/><path d="M14.5 8.5l2 2"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.6-4.5L4 8"/><path d="M4 3v5h5"/><path d="M4 13a8 8 0 0 0 14.6 4.5L20 16"/><path d="M20 21v-5h-5"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
  monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 16l-4-4 4-4"/><path d="M6 12h10"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  more: '<circle cx="5" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="19" cy="12" r="1.3" fill="currentColor"/>',
  alert: '<path d="M12 4l9 16H3L12 4z"/><path d="M12 10v4"/><path d="M12 17v.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 8v.01"/>',
  chevronRight: '<path d="M9 6l6 6-6 6"/>',
  chevronLeft: '<path d="M15 6l-6 6 6 6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  server: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18z"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4.2-6 8-6s7 2 8 6"/>',
  plug: '<path d="M9 3v5M15 3v5"/><path d="M6 8h12v3a6 6 0 0 1-12 0V8z"/><path d="M12 17v4"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5z"/><path d="M14 3v5h5"/>',
  ban: '<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>',
  database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  gauge: '<path d="M4 18a8 8 0 1 1 16 0"/><path d="M12 18l4-6"/>',
  arrowDown: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  arrowUp: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  zap: '<path d="M13 3L4 14h7l-1 7 9-11h-7l1-7z"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  network: '<rect x="9" y="2.5" width="6" height="5" rx="1.2"/><rect x="2.5" y="16.5" width="6" height="5" rx="1.2"/><rect x="15.5" y="16.5" width="6" height="5" rx="1.2"/><path d="M12 7.5v4.5M5.5 16.5V12h13v4.5"/>',
  command: '<path d="M9 6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6z"/>',
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
  chevronDown: '<path d="M6 9l6 6 6-6"/>',
  router: '<rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 16.5h.01M11 16.5h.01"/><path d="M15 13V9"/><path d="M12 6.5a4.5 4.5 0 0 1 6 0"/><path d="M10 4a8 8 0 0 1 10 0"/>',
  cloud: '<path d="M7 18h10.5a4 4 0 0 0 .6-7.96A6 6 0 0 0 6.6 9.2 4.5 4.5 0 0 0 7 18z"/>',
  laptop: '<rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19h20"/>',
};

export function icon(name, cls = '') {
  return raw(`<svg class="icon ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`);
}

// ---------------------------------------------------------------- buttons
// Every .btn and .chip in the app is made by button() / chip(), so they all share one size scale,
// icon size, spacing and behaviour. test/ui.test.js fails if a view writes class="btn" by hand.

const BUTTON_VARIANTS = {
  secondary: '', primary: 'primary', ghost: 'ghost',
  danger: 'danger', 'danger-ghost': 'ghost danger', 'danger-solid': 'danger solid',
};

/** Extra attributes: true -> bare attribute, false/null/undefined -> left out, else escaped value. */
function attrs(map) {
  return Object.entries(map).map(([k, v]) => {
    if (v === false || v === null || v === undefined) return '';
    if (!/^[a-z][a-z0-9-]*$/i.test(k)) throw new Error(`Bad attribute name: ${k}`);
    return v === true ? ` ${k}` : ` ${k}="${esc(v)}"`;
  }).join('');
}

/**
 * The app's button.
 *   label     visible text (string or html`` fragment). With iconOnly it becomes the aria-label and tooltip.
 *   icon      icon name, drawn before the label
 *   content   custom markup instead of the icon (e.g. an avatar in an iconOnly button)
 *   variant   'secondary' (default), 'primary', 'ghost', 'danger', 'danger-ghost' or 'danger-solid'
 *   size      'md' (default, 36px) or 'sm' (30px)
 *   iconOnly  square button that shows only the icon
 *   compact   the label hides on narrow screens and only the icon stays (page header actions)
 *   block     full width
 *   href      a link that looks like a button
 *   type      'button' (default) or 'submit'
 *   attrs     extra attributes, e.g. { 'data-retry': true, disabled: !ready }
 *   cls       extra classes for layout only (never for looks)
 */
export function button({
  label = '', icon: name, content, variant = 'secondary', size = 'md', iconOnly = false, compact = false,
  block = false, href, type = 'button', attrs: extra = {}, cls = '',
} = {}) {
  if (!(variant in BUTTON_VARIANTS)) throw new Error(`button(): unknown variant "${variant}"`);
  if (iconOnly && !name && !content) throw new Error('button(): iconOnly needs an icon or content');
  if (compact && !name) throw new Error('button(): compact needs an icon');
  const classes = ['btn', BUTTON_VARIANTS[variant], size === 'sm' && 'sm', iconOnly && 'icon-only', compact && 'compact', block && 'block', cls]
    .filter(Boolean).join(' ');
  const a = { ...extra };
  if (iconOnly || compact) {
    // The label is (or may be) hidden, so screen readers and tooltips get it from here
    // A plain string is used as it is (attrs() escapes it); an html`` fragment loses its tags
    const text = (label instanceof Raw
      ? label.s.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
      : String(label)).trim();
    if (!text) throw new Error('button(): iconOnly and compact need a label for screen readers');
    a['aria-label'] ??= text;
    if (iconOnly) a.title ??= text;
  }
  const inner = html`${name ? icon(name) : ''}${content || ''}${iconOnly || label === '' ? '' : html`<span class="btn-label">${label}</span>`}`;
  return href
    ? raw(`<a class="${classes}" href="${esc(href)}"${attrs(a)}>${inner}</a>`)
    : raw(`<button type="${type === 'submit' ? 'submit' : 'button'}" class="${classes}"${attrs(a)}>${inner}</button>`);
}

/** A small pill button in a .chips row: presets, suggestions, quick picks. */
export function chip({ label, active = false, attrs: extra = {} } = {}) {
  return raw(`<button type="button" class="chip${active ? ' active' : ''}"${attrs(extra)}>${html`${label}`}</button>`);
}

// ------------------------------------------------------------ formatting
const UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];

export function fmtBytes(n, { digits } = {}) {
  n = Number(n) || 0;
  if (n < 1024) return `${Math.round(n)} B`;
  let i = 0;
  while (n >= 1024 && i < UNITS.length - 1) { n /= 1024; i++; }
  const d = digits ?? (n >= 100 ? 0 : n >= 10 ? 1 : 2);
  return `${n.toFixed(d)} ${UNITS[i]}`;
}

/** Split into value + unit for stat tiles. */
export function bytesParts(n) {
  const s = fmtBytes(n);
  const i = s.lastIndexOf(' ');
  return [s.slice(0, i), s.slice(i + 1)];
}

export const fmtRate = (bps) => `${fmtBytes(bps, { digits: bps >= 1024 * 100 ? 0 : 1 })}/s`;

/** Compact axis label for bytes (clean steps). */
export function fmtAxisBytes(n) {
  if (!n) return '0';
  const s = fmtBytes(n);
  return s.replace(/\.0+ /, ' ').replace(/(\.\d*?)0+ /, '$1 ');
}

export const fmtNum = (n) => new Intl.NumberFormat(locale).format(n || 0);

export function timeAgo(ts, now = Date.now()) {
  if (!ts) return t('never');
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 10) return t('just now');
  if (s < 60) return t('{n}s ago', { n: s });
  const m = Math.round(s / 60);
  if (m < 60) return t('{n} min ago', { n: m });
  const h = Math.round(m / 60);
  if (h < 24) return t('{n} h ago', { n: h });
  const d = Math.round(h / 24);
  if (d < 30) return t('{n} d ago', { n: d });
  return fmtDate(ts);
}

export function timeUntil(ts, now = Date.now()) {
  const s = Math.round((ts - now) / 1000);
  if (s <= 0) return t('expired');
  const m = Math.floor(s / 60);
  if (m < 60) return t('in {n} min', { n: m });
  const h = Math.floor(m / 60);
  if (h < 48) return t('in {n} h', { n: h });
  return t('in {n} days', { n: Math.floor(h / 24) });
}

export function fmtDuration(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 1) return t('< 1 min');
  if (m < 60) return t('{n} min', { n: m });
  const h = Math.floor(m / 60);
  if (h < 48) return t('{h}h {m}m', { h, m: String(m % 60).padStart(2, '0') });
  const d = Math.floor(h / 24);
  return t('{d}d {h}h', { d, h: h % 24 });
}

export const fmtDate = (ts) => new Date(ts).toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' });
export const fmtDateTime = (ts) => new Date(ts).toLocaleString(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
export const fmtTime = (ts) => new Date(ts).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });

export function initials(name) {
  const parts = String(name).replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/);
  return ((parts[0]?.[0] || '?') + (parts.length > 1 ? parts[parts.length - 1][0] : parts[0]?.[1] || '')).toUpperCase();
}

export const tz = () => new Date().getTimezoneOffset();

// ----------------------------------------------------------------- toasts
let toastRoot;
export function toast(message, type = 'success', ms = 3500) {
  if (!toastRoot) {
    toastRoot = document.createElement('div');
    toastRoot.className = 'toasts';
    toastRoot.setAttribute('aria-live', 'polite');
    document.body.append(toastRoot);
  }
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.title = t('Click to dismiss');
  el.innerHTML = html`${icon(type === 'error' ? 'alert' : type === 'warning' ? 'alert' : 'check')}<span>${message}</span>`;
  el.addEventListener('click', () => el.remove());
  toastRoot.append(el);
  while (toastRoot.children.length > 4) toastRoot.firstChild.remove();
  // Errors stay a little longer so they can be read
  setTimeout(() => el.remove(), type === 'error' ? Math.max(ms, 6000) : ms);
}

/** Run an async action while showing a spinner on the button. */
export async function busy(btn, fn) {
  if (!btn) return fn();
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  try {
    return await fn();
  } finally {
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
  }
}

/** Download rows (array of arrays) as a CSV file. */
export function downloadCsv(filename, rows) {
  const cell = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const text = rows.map((r) => r.map(cell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([`﻿${text}`], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Password inputs get a show/hide button: <div class="pw-wrap"><input type=password><button data-reveal>. */
export function passwordInput(attrs) {
  return html`<div class="pw-wrap"><input class="input" type="password" ${raw(attrs)}>
    <button type="button" class="pw-toggle" data-reveal aria-label="${t('Show password')}" title="${t('Show password')}">${icon('eye')}</button></div>`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-reveal]');
  if (!b) return;
  const input = b.parentElement.querySelector('input');
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  b.setAttribute('aria-label', show ? t('Hide password') : t('Show password'));
  b.title = b.getAttribute('aria-label');
  b.classList.toggle('on', show);
  input.focus();
});

export function toastResult(result, okMessage) {
  if (result && result.warning) toast(tServer(result.warning), 'warning', 7000);
  else if (okMessage) toast(okMessage);
}

// ----------------------------------------------------------------- modals
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const modalStack = [];
let modalSeq = 0;

// Only the top-most dialog reacts to Escape/Tab, so stacked dialogs behave.
document.addEventListener('keydown', (e) => {
  const top = modalStack[modalStack.length - 1];
  if (!top) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    top.close();
  } else if (e.key === 'Tab') {
    const items = [...top.el.querySelectorAll(FOCUSABLE)].filter((x) => x.offsetParent !== null);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (!top.el.contains(document.activeElement)) {
      e.preventDefault();
      first.focus();
    } else if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }
});

export const modalOpen = () => modalStack.length > 0;

export function modal({ title, sub = '', body = '', foot = '', wide = false, bare = false, className = '', onClose, closeOnBackdrop = true } = {}) {
  const id = `dlg-${++modalSeq}`;
  const backdrop = document.createElement('div');
  backdrop.className = `modal-backdrop ${bare ? 'top' : ''}`;
  backdrop.innerHTML = html`
    <div class="modal ${wide ? 'wide' : ''} ${className}" role="dialog" aria-modal="true" ${bare ? raw(`aria-label="${esc(title)}"`) : raw(`aria-labelledby="${id}-t"`)} ${sub ? raw(`aria-describedby="${id}-d"`) : ''} tabindex="-1">
      ${bare ? '' : html`<div class="modal-head">
        <div class="grow"><h2 id="${id}-t">${title}</h2>${sub ? html`<div class="sub" id="${id}-d">${sub}</div>` : ''}</div>
        ${button({ label: t('Close'), icon: 'x', variant: 'ghost', size: 'sm', iconOnly: true, attrs: { 'data-close': true } })}
      </div>`}
      <div class="modal-body">${body}</div>
      ${foot ? html`<div class="modal-foot">${foot}</div>` : ''}
    </div>`;
  const prevFocus = document.activeElement;
  let closed = false;
  const entry = { el: null, close: null };
  const close = () => {
    if (closed) return;
    closed = true;
    backdrop.remove();
    modalStack.splice(modalStack.indexOf(entry), 1);
    if (!modalStack.length) document.body.classList.remove('modal-open');
    prevFocus?.focus?.();
    onClose?.();
  };
  backdrop.addEventListener('mousedown', (e) => { if (closeOnBackdrop && e.target === backdrop) close(); });
  on(backdrop, 'click', '[data-close]', close);
  document.body.append(backdrop);
  document.body.classList.add('modal-open');
  entry.el = backdrop.querySelector('.modal');
  entry.close = close;
  modalStack.push(entry);
  const first = backdrop.querySelector('[autofocus], .modal-body input:not([type=checkbox]), .modal-body select, .modal-body textarea');
  (first || entry.el).focus?.();
  return { el: entry.el, close };
}

/**
 * Confirmation dialog. With `typeToConfirm`, the user must type that word
 * before the (destructive) action is allowed, for things that cannot be undone.
 */
export function confirmDialog({ title, message, confirmLabel = t('Confirm'), danger = false, typeToConfirm = null }) {
  return new Promise((resolve) => {
    let result = false;
    const m = modal({
      title,
      body: html`<p class="text-2">${message}</p>
        ${typeToConfirm ? html`<div class="field"><label for="ttc">${th('Type {word} to confirm', { word: html`<code>${typeToConfirm}</code>` })}</label>
          <input class="input mono" id="ttc" data-ttc autocomplete="off" spellcheck="false"></div>` : ''}`,
      foot: html`${button({ label: t('Cancel'), attrs: { 'data-close': true } })}
        ${button({ label: confirmLabel, variant: danger ? 'danger-solid' : 'primary', attrs: { 'data-ok': true, disabled: !!typeToConfirm } })}`,
      onClose: () => resolve(result),
    });
    const ok = m.el.querySelector('[data-ok]');
    const ttc = m.el.querySelector('[data-ttc]');
    if (ttc) {
      ttc.focus();
      ttc.addEventListener('input', () => { ok.disabled = ttc.value.trim() !== typeToConfirm; });
      ttc.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !ok.disabled) ok.click(); });
    } else {
      ok.focus();
    }
    ok.addEventListener('click', () => { result = true; m.close(); });
  });
}

// ------------------------------------------------------------- clipboard
export async function copyText(text, label = t('Copied to clipboard')) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  toast(label);
}

export function copyable(value, { display = value, mono = true } = {}) {
  return html`<span class="copyable">${mono ? html`<code title="${value}">${display}</code>` : html`<span>${display}</span>`}<button type="button" class="copy-btn" data-copy="${value}" title="${t('Copy')}" aria-label="${t('Copy')}">${icon('copy')}</button></span>`;
}

/** Global handler for [data-copy] buttons. */
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-copy]');
  if (b) copyText(b.getAttribute('data-copy'));
});

// --------------------------------------------------------------- tooltip
let tipEl;
export function showTooltip(content, x, y) {
  if (!tipEl) {
    tipEl = document.createElement('div');
    tipEl.className = 'tooltip';
    tipEl.setAttribute('role', 'tooltip');
    document.body.append(tipEl);
  }
  tipEl.innerHTML = String(content);
  tipEl.classList.add('show');
  const r = tipEl.getBoundingClientRect();
  const pad = 14;
  let left = x + pad;
  let top = y + pad;
  if (left + r.width > window.innerWidth - 8) left = x - r.width - pad;
  if (top + r.height > window.innerHeight - 8) top = y - r.height - pad;
  tipEl.style.left = `${Math.max(8, left)}px`;
  tipEl.style.top = `${Math.max(8, top)}px`;
}
export function hideTooltip() {
  tipEl?.classList.remove('show');
}

// ------------------------------------------------------------------ menu
let openMenu = null;
export function closeMenus({ refocus = false } = {}) {
  const anchor = openMenu?.anchor;
  openMenu?.remove();
  openMenu = null;
  anchor?.setAttribute('aria-expanded', 'false');
  if (refocus) anchor?.focus();
}
document.addEventListener('click', (e) => {
  if (openMenu && !e.target.closest('.menu') && !e.target.closest('[data-menu-open]')) closeMenus();
});
// Arrow keys move through the open menu (WAI-ARIA menu pattern)
document.addEventListener('keydown', (e) => {
  if (!openMenu) return;
  const items = [...openMenu.querySelectorAll('[role=menuitem], [role=menuitemradio]')];
  const i = items.indexOf(document.activeElement);
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenus({ refocus: true }); return; }
  if (e.key === 'Tab') { closeMenus(); return; }
  let next = null;
  if (e.key === 'ArrowDown') next = items[(i + 1) % items.length];
  if (e.key === 'ArrowUp') next = items[(i - 1 + items.length) % items.length];
  if (e.key === 'Home') next = items[0];
  if (e.key === 'End') next = items[items.length - 1];
  if (next) { e.preventDefault(); next.focus(); }
}, true);

window.addEventListener('scroll', () => closeMenus(), { passive: true, capture: true });
window.addEventListener('resize', () => closeMenus());

/**
 * Show a dropdown menu anchored to `button`.
 * items: [{label, icon, danger, onClick, checked, hint} | 'sep' | {header}]
 */
export function showMenu(button, items, { align = 'end' } = {}) {
  const wasOpen = openMenu && openMenu.anchor === button;
  closeMenus();
  if (wasOpen) return;
  button.setAttribute('data-menu-open', '');
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'true');
  const menu = document.createElement('div');
  menu.className = 'menu';
  menu.setAttribute('role', 'menu');
  menu.innerHTML = items.map((it, i) => {
    if (it === 'sep') return '<hr>';
    if (it.header) return String(html`<div class="menu-header">${it.header}</div>`);
    const role = it.checked === undefined ? 'menuitem' : 'menuitemradio';
    return String(html`<button type="button" role="${role}" ${it.checked !== undefined ? raw(`aria-checked="${!!it.checked}"`) : ''} data-i="${i}" class="${it.danger ? 'danger' : ''}">
      ${it.icon ? icon(it.icon) : ''}<span class="grow">${it.label}</span>${it.hint ? html`<kbd>${it.hint}</kbd>` : ''}${it.checked ? icon('check', 'menu-check') : ''}</button>`);
  }).join('');
  Object.assign(menu.style, { position: 'fixed', right: 'auto', visibility: 'hidden' });
  document.body.append(menu);
  const br = button.getBoundingClientRect();
  const mr = menu.getBoundingClientRect();
  let top = br.bottom + 6;
  if (top + mr.height > window.innerHeight - 8) top = br.top - mr.height - 6;
  const left = align === 'start' ? br.left : br.right - mr.width;
  menu.style.left = `${Math.max(8, Math.min(left, window.innerWidth - mr.width - 8))}px`;
  menu.style.top = `${Math.max(8, top)}px`;
  menu.style.visibility = '';
  menu.anchor = button;
  menu.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-i]');
    if (!b) return;
    e.stopPropagation();
    closeMenus();
    items[Number(b.dataset.i)].onClick();
  });
  openMenu = menu;
  menu.querySelector('button')?.focus();
}

export function debounce(fn, ms = 200) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

/** Read a form into a plain object (checkboxes -> boolean). */
export function formData(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled) continue;
    if (el.type === 'checkbox') out[el.name] = el.checked;
    else if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; }
    else out[el.name] = el.value;
  }
  return out;
}

/** Show a server validation error next to its field (err.field) or in a form-level box. */
export function showFormError(form, err) {
  for (const f of form.querySelectorAll('.field.invalid')) {
    f.classList.remove('invalid');
    f.querySelector('.error-text')?.remove();
  }
  const box = form.querySelector('.form-error');
  if (box) box.hidden = true;
  if (!err) return;
  const input = err.field && form.querySelector(`[name="${err.field}"]`);
  const field = input?.closest('.field');
  if (field) {
    field.classList.add('invalid');
    const t = document.createElement('div');
    t.className = 'error-text';
    t.textContent = err.message;
    field.append(t);
    const details = field.closest('details');
    if (details) details.open = true;
    input.focus();
  } else if (box) {
    box.textContent = err.message;
    box.hidden = false;
  } else {
    toast(err.message, 'error');
  }
}
