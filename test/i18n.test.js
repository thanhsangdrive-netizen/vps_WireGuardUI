'use strict';

// Translation checks for the web UI (web/src): every key used has a Vietnamese entry, placeholders
// match, no em dashes, and server messages with values are matched by pattern.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const SRC = path.join(__dirname, '..', 'web', 'src');
const I18N = path.join(SRC, 'i18n');
const placeholders = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

/** Source files of the UI (the i18n folder and the generated shadcn components hold no UI text). */
function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) return d.name === 'i18n' || d.name === 'ui' ? [] : sourceFiles(p);
    return /\.(tsx?|jsx?)$/.test(d.name) && !d.name.endsWith('.d.ts') ? [p] : [];
  });
}

/** Literal first arguments of t('…') / th('…') calls (single, double or plain backtick quotes). */
function usedKeys() {
  const keys = new Map();
  const re = /\bth?\(\s*(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\$]|\\.)*)`)/g;
  for (const file of sourceFiles(SRC)) {
    // Skip comment lines (they hold usage examples, not UI text)
    const src = fs.readFileSync(file, 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
    for (const m of src.matchAll(re)) {
      const raw = m[1] ?? m[2] ?? m[3];
      const key = raw.replace(/\\(['"`\\])/g, '$1').replace(/\\n/g, '\n');
      if (!keys.has(key)) keys.set(key, path.relative(SRC, file).replace(/\\/g, '/'));
    }
  }
  return keys;
}

const quiet = async (fn) => {
  // "module type not specified" notice for the ES modules under web/src
  const warn = process.listeners('warning');
  process.removeAllListeners('warning');
  try { return await fn(); } finally { warn.forEach((l) => process.on('warning', l)); }
};
const loadVi = () => quiet(() => import(pathToFileURL(path.join(I18N, 'vi.js')).href));
const loadCore = () => quiet(() => import(pathToFileURL(path.join(I18N, 'core.js')).href));

test('Vietnamese dictionary: valid entries, same placeholders, no em dash', async () => {
  const dict = (await loadVi()).default;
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
  const dict = (await loadVi()).default;
  const keys = usedKeys();
  assert.ok(keys.size > 300, `found only ${keys.size} keys: is the scan still finding the UI?`);
  const missing = [...keys].filter(([k]) => !(k in dict)).map(([k, f]) => `${f}: ${k}`);
  assert.deepEqual(missing, []);
});

test('no em dash in UI text', () => {
  const found = [];
  for (const file of sourceFiles(SRC)) {
    fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      if (line.includes('—')) found.push(`${path.relative(SRC, file)}:${i + 1}`);
    });
  }
  assert.deepEqual(found, []);
});

test('tServer translates server messages, including ones with values', async () => {
  const vi = await loadVi();
  const { createTranslator } = await loadCore();
  const { t, tServer } = createTranslator(vi.default, vi.server, 'vi');
  assert.notEqual(tServer('Wrong username or password'), 'Wrong username or password');
  // A message with a value matches its pattern key (server part only) and keeps the value
  const patternKey = Object.keys(vi.server).find((k) => /"\{\w+\}"/.test(k));
  assert.ok(patternKey, 'server dictionary has pattern keys');
  const sample = patternKey.replace(/\{\w+\}/g, 'Zeta 42');
  const out = tServer(sample);
  assert.notEqual(out, sample);
  assert.match(out, /Zeta 42/);
  // Unknown text passes through unchanged, and generic UI keys never match server text
  assert.equal(tServer('Totally unknown message 123'), 'Totally unknown message 123');
  const uiOnly = Object.keys(vi.default).find((k) => /^\{\w+\} \w+$/.test(k) && !(k in vi.server));
  if (uiOnly) {
    const msg = uiOnly.replace(/\{\w+\}/, 'Zeta');
    if (!(msg in vi.default)) assert.equal(tServer(msg), msg);
  }
  assert.equal(t('Delete {name}?', { name: 'x' }).includes('x'), true);
  // English passes everything through
  const en = createTranslator(vi.default, vi.server, 'en');
  assert.equal(en.tServer('Wrong username or password'), 'Wrong username or password');
});
