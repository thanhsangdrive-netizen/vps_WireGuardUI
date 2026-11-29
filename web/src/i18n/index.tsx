// Translations. English text is the key: a missing translation simply shows English.
//
//   t('Save')                                   -> 'Lưu'
//   t('Delete {name}?', { name: c.name })       -> 'Xóa Alice?'
//   th('Open {app} and scan', { app: <strong>WireGuard</strong> })   -> React nodes (markup stays out of translations)
//   tServer(message)                            -> translates messages that come from the server,
//                                                  including ones with values in them ("{x}" keys)
//
// The dictionary loads with top-level await, so every module that imports this file can call t()
// while it is being evaluated. Changing the language reloads the page.

import { Fragment, type ReactNode } from 'react';
import { createTranslator } from './core.js';

export const LANGS = [
  { key: 'en', label: 'English' },
  { key: 'vi', label: 'Tiếng Việt' },
] as const;
export type Lang = (typeof LANGS)[number]['key'];
const STORAGE_KEY = 'wgui-lang';

function detect(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (LANGS.some((l) => l.key === saved)) return saved as Lang;
  } catch { /* storage blocked */ }
  for (const l of navigator.languages || [navigator.language || 'en']) {
    const base = String(l).toLowerCase().split('-')[0];
    if (LANGS.some((x) => x.key === base)) return base as Lang;
  }
  return 'en';
}

export const lang: Lang = detect();
let dict: Record<string, string> = {};
let serverDict: Record<string, string> = {};
if (lang === 'vi') {
  try {
    const mod = await import('./vi.js');
    dict = mod.default as Record<string, string>;
    serverDict = (mod.server || {}) as Record<string, string>;
  } catch {
    dict = {};
  }
}
document.documentElement.lang = lang;

type Vars = Record<string, string | number | null | undefined>;
const tr = createTranslator(dict, serverDict, lang);

/** Translate an English UI string. */
export const t: (str: string, vars?: Vars) => string = tr.t;

/** Translate a message produced by the server (error, warning, audit log entry). */
export const tServer: (msg: unknown) => string = tr.tServer;

/** Translate and put React nodes (bold text, code, links) in the placeholders. */
export function th(str: string, vars: Record<string, ReactNode> = {}): ReactNode {
  return tr.raw(str).split(/(\{\w+\})/g).map((p: string, i: number) => {
    const m = /^\{(\w+)\}$/.exec(p);
    return <Fragment key={i}>{m && m[1] in vars ? vars[m[1]] : p}</Fragment>;
  });
}

export function setLang(key: Lang) {
  try { localStorage.setItem(STORAGE_KEY, key); } catch { /* storage blocked */ }
  location.reload();
}

/** Locale for dates and numbers. */
export const locale: string | undefined = lang === 'vi' ? 'vi-VN' : undefined;
