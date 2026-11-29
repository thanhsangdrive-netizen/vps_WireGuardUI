'use strict';

// Translation checks: every key used in the UI has a Vietnamese entry, placeholders
// match, no em dashes, and server messages with values are matched by pattern.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const PUBLIC = path.join(__dirname, '..', 'public', 'js');
const placeholders = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

function jsFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) return d.name === 'i18n' ? [] : jsFiles(p);
    return d.name.endsWith('.js') && d.name !== 'i18n.js' ? [p] : [];
  });
}

/** Literal first arguments of t('…') / th('…') calls (single, double or plain backtick quotes). */
function usedKeys() {
  const keys = new Map();
  const re = /\bth?\(\s*(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\$]|\\.)*)`)/g;
  for (const file of jsFiles(PUBLIC)) {
    // Skip comment lines (they hold usage examples, not UI text)
    const src = fs.readFileSync(file, 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
    for (const m of src.matchAll(re)) {
      const raw = m[1] ?? m[2] ?? m[3];
      const key = raw.replace(/\\(['"`\\])/g, '$1').replace(/\\n/g, '\n');
      if (!keys.has(key)) keys.set(key, path.relative(PUBLIC, file));
    }
  }
  return keys;
}

async function loadDict() {
  return (await import(pathToFileURL(path.join(PUBLIC, 'i18n', 'vi.js')).href)).default;
}

test('Vietnamese dictionary: valid entries, same placeholders, no em dash', async () => {
  const dict = await loadDict();
  const entries = Object.entries(dict);
  assert.ok(entries.length > 300, `dictionary has only ${entries.length} entries`);
  const problems = [];
  for (const [k, v] of entries) {
    if (typeof v !== 'string' || !v.trim()) problems.push(`empty: ${k}`);
    else if (placeholders(k).join() !== placeholders(v).join()) problems.push(`placeholders differ: "${k}" -> "${v}"`);
    if (/—/.test(v) || /—/.test(k)) problems.push(`em dash: "${k}" -> "${v}"`);
    if (/<\/?(strong|code|a|em|b|i|span|div|br|p|kbd)\b[^>]*>/i.test(v)) problems.push(`markup in translation: "${v}"`);
  }
  assert.deepEqual(problems, []);
});

test('every t()/th() key used in the UI is translated', async () => {
  const dict = await loadDict();
  const missing = [...usedKeys()].filter(([k]) => !(k in dict)).map(([k, f]) => `${f}: ${k}`);
  assert.deepEqual(missing, []);
});

test('tServer translates server messages, including ones with values', async () => {
  const store = new Map([['wgui-lang', 'vi']]);
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  globalThis.document = { documentElement: {} };
  const i18n = await import(pathToFileURL(path.join(PUBLIC, 'i18n.js')).href);
  assert.equal(i18n.lang, 'vi');
  assert.equal(globalThis.document.documentElement.lang, 'vi');
  assert.notEqual(i18n.tServer('Wrong username or password'), 'Wrong username or password');
  // A message with a value matches its pattern key (server part only) and keeps the value
  const { server } = await import(pathToFileURL(path.join(PUBLIC, 'i18n', 'vi.js')).href);
  const patternKey = Object.keys(server).find((k) => /"\{\w+\}"/.test(k));
  assert.ok(patternKey, 'server dictionary has pattern keys');
  const sample = patternKey.replace(/\{\w+\}/g, 'Zeta 42');
  const out = i18n.tServer(sample);
  assert.notEqual(out, sample);
  assert.match(out, /Zeta 42/);
  // Unknown text passes through unchanged, and generic UI keys never match server text
  assert.equal(i18n.tServer('Totally unknown message 123'), 'Totally unknown message 123');
  const dict = await loadDict();
  const uiOnly = Object.keys(dict).find((k) => /^\{\w+\} \w+$/.test(k) && !(k in server));
  if (uiOnly) {
    const msg = uiOnly.replace(/\{\w+\}/, 'Zeta');
    if (!(msg in dict)) assert.equal(i18n.tServer(msg), msg);
  }
  assert.equal(i18n.t('Delete {name}?', { name: 'x' }).includes('x'), true);
});
