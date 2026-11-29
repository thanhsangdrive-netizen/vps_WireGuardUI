// Translations. English text is the key: a missing translation simply shows English.
//
//   t('Save')                                   -> 'Lưu'
//   t('Delete {name}?', { name: c.name })       -> 'Xóa Alice?'
//   th('Open {app} and scan', { app: html`<strong>WireGuard</strong>` })   (in ui.js: keeps markup safe)
//   tServer(message)                            -> translates messages that come from the server,
//                                                  including ones with values in them ("{x}" keys)
//
// The dictionary loads with top-level await, so every module that imports this file
// (directly or through ui.js) can call t() while it is being evaluated.

export const LANGS = [
  { key: 'en', label: 'English' },
  { key: 'vi', label: 'Tiếng Việt' },
];
const STORAGE_KEY = 'wgui-lang';

function detect() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (LANGS.some((l) => l.key === saved)) return saved;
  } catch { /* storage blocked */ }
  for (const l of navigator.languages || [navigator.language || 'en']) {
    const base = String(l).toLowerCase().split('-')[0];
    if (LANGS.some((x) => x.key === base)) return base;
  }
  return 'en';
}

export const lang = detect();
let dict = {};
let serverDict = {};
if (lang !== 'en') {
  try {
    const mod = await import(`./i18n/${lang}.js`);
    dict = mod.default;
    serverDict = mod.server || {};
  } catch {
    dict = {};
  }
}
document.documentElement.lang = lang;

const fill = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s);

/** Translate an English UI string. */
export function t(str, vars) {
  const s = Object.prototype.hasOwnProperty.call(dict, str) ? dict[str] : str;
  return fill(s, vars);
}

// Server messages may contain values: keys like 'Client "{name}" created' match by pattern
let patterns = null;
function compilePatterns() {
  patterns = [];
  for (const [key, value] of Object.entries(serverDict)) {
    if (!/\{\w+\}/.test(key)) continue;
    const names = [];
    const src = key.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\\?\{(\w+)\\?\}/g, (m, k) => { names.push(k); return '(.+?)'; });
    patterns.push({ re: new RegExp(`^${src}$`, 's'), names, value });
  }
}

/** Translate a message produced by the server (error, warning, audit log entry). */
export function tServer(msg) {
  const m = String(msg ?? '');
  if (lang === 'en' || !m) return m;
  if (Object.prototype.hasOwnProperty.call(dict, m)) return dict[m];
  if (!patterns) compilePatterns();
  for (const p of patterns) {
    const hit = p.re.exec(m);
    if (hit) {
      const vars = {};
      p.names.forEach((n, i) => { vars[n] = hit[i + 1]; });
      return fill(p.value, vars);
    }
  }
  return m;
}

export function setLang(key) {
  try { localStorage.setItem(STORAGE_KEY, key); } catch { /* storage blocked */ }
  location.reload();
}

/** Locale for dates and numbers. */
export const locale = lang === 'vi' ? 'vi-VN' : undefined;
