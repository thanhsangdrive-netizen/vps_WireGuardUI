'use strict';

// Button consistency checks for the web UI (no browser needed):
//   - every .btn / .chip is made by button() / chip() in public/js/ui.js, never written by hand
//   - every <button> says its type, so none of them submits a form by accident
//   - the CSS guard that keeps button icons at their own size is in place
//   - button() renders the classes, attributes and labels the CSS and views rely on
// For layout problems (icon size, overflow, contrast, overlap) see test/ui-audit.browser.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const PUBLIC = path.join(__dirname, '..', 'public');
const JS = path.join(PUBLIC, 'js');

function jsFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) return d.name === 'i18n' ? [] : jsFiles(p);
    return d.name.endsWith('.js') ? [p] : [];
  });
}

/** Source without comment lines (they may show markup as an example). */
const code = (file) => fs.readFileSync(file, 'utf8').split('\n').map((l) => (/^\s*(\/\/|\*|\/\*)/.test(l) ? '' : l));
const rel = (file) => path.relative(path.join(__dirname, '..'), file).replace(/\\/g, '/');

test('every .btn and .chip is made with button() / chip()', () => {
  const found = [];
  for (const file of jsFiles(JS)) {
    if (path.basename(file) === 'ui.js') continue;
    code(file).forEach((line, i) => {
      // "btn" / "chip" as a whole class name (user-btn, group-chip and the like are other components)
      if (/class(Name)?\s*=\s*["'`][^"'`]*(?<![-\w])(btn|chip)(?![-\w])/.test(line)) found.push(`${rel(file)}:${i + 1}: ${line.trim().slice(0, 120)}`);
    });
  }
  assert.deepEqual(found, [], `Use button()/chip() from ui.js instead of hand-written markup:\n${found.join('\n')}`);
});

test('every <button> in a template has a type', () => {
  const found = [];
  for (const file of jsFiles(JS)) {
    const src = code(file).join('\n');
    // A tag runs to the first '>' that is not part of an arrow function inside ${...}
    for (const m of src.matchAll(/<button\b((?:=>|[^>])*)>/g)) {
      if (/\btype\s*=/.test(m[1])) continue;
      const line = src.slice(0, m.index).split('\n').length;
      found.push(`${rel(file)}:${line}: ${m[0].slice(0, 100)}`);
    }
  }
  assert.deepEqual(found, [], `Add type="button" (or type="submit"):\n${found.join('\n')}`);
});

test('the CSS keeps button icons at their own size', () => {
  const css = fs.readFileSync(path.join(PUBLIC, 'css', 'app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = css.match(/\.btn > \.icon\s*\{([^}]*)\}/);
  assert.ok(rule, 'missing the ".btn > .icon" guard rule');
  for (const prop of ['width', 'height', 'margin', 'color']) {
    assert.match(rule[1], new RegExp(`${prop}:[^;]*!important`), `the guard rule must set ${prop} with !important`);
  }
  // Container icon rules use the child combinator, so they only style their own icon
  for (const container of ['.empty', '.banner', '.toast']) {
    const leaky = new RegExp(`(^|[\\s,}])${container.replace('.', '\\.')}(\\.[\\w-]+)*\\s+\\.icon\\b`, 'm');
    assert.doesNotMatch(css, leaky, `${container} .icon also hits icons inside buttons: use "${container} > .icon"`);
  }
});

test('button() and chip() render what the CSS and views expect', async () => {
  // ui.js is a browser module: give it the little DOM it touches while loading
  globalThis.document = { documentElement: {}, addEventListener() {}, body: { classList: { add() {}, remove() {} } } };
  globalThis.window = globalThis;
  globalThis.addEventListener = () => {};
  const warn = process.listeners('warning');
  process.removeAllListeners('warning'); // "module type not specified" notice for public/js
  const ui = await import(pathToFileURL(path.join(JS, 'ui.js')).href);
  warn.forEach((l) => process.on('warning', l));
  const s = (x) => String(x);

  const retry = s(ui.button({ label: 'Try again', icon: 'refresh', attrs: { 'data-retry': true } }));
  assert.match(retry, /^<button type="button" class="btn" data-retry><svg class="icon /);
  assert.match(retry, /<span class="btn-label">Try again<\/span><\/button>$/);

  const more = s(ui.button({ label: 'More for "A"', icon: 'more', variant: 'ghost', size: 'sm', iconOnly: true }));
  assert.match(more, /class="btn ghost sm icon-only"/);
  assert.match(more, /aria-label="More for &quot;A&quot;" title="More for &quot;A&quot;"/);
  assert.doesNotMatch(more, /btn-label/);

  const compact = s(ui.button({ label: 'New client', icon: 'plus', variant: 'primary', compact: true }));
  assert.match(compact, /class="btn primary compact" aria-label="New client"/);
  assert.match(compact, /<span class="btn-label">New client<\/span>/);

  assert.match(s(ui.button({ label: 'Delete', variant: 'danger-solid' })), /class="btn danger solid"/);
  assert.match(s(ui.button({ label: 'Revoke', variant: 'danger-ghost' })), /class="btn ghost danger"/);
  assert.match(s(ui.button({ label: 'Save', type: 'submit', variant: 'primary', block: true })), /^<button type="submit" class="btn primary block">/);
  assert.match(s(ui.button({ label: 'Next', attrs: { disabled: true, hidden: false, 'data-page': 2 } })), /class="btn" disabled data-page="2">/);

  const link = s(ui.button({ label: 'Open <b>', href: '#/x?a=1&b=2', variant: 'ghost', attrs: { download: true } }));
  assert.match(link, /^<a class="btn ghost" href="#\/x\?a=1&amp;b=2" download>/);
  assert.match(link, /Open &lt;b&gt;/);

  assert.throws(() => ui.button({ label: 'x', variant: 'fancy' }), /unknown variant/);
  assert.throws(() => ui.button({ icon: 'x', iconOnly: true }), /label/);
  assert.throws(() => ui.button({ label: 'x', compact: true }), /icon/);
  assert.throws(() => ui.button({ label: 'x', attrs: { 'on click': 'y' } }), /attribute/);

  assert.equal(s(ui.chip({ label: 'Web "only"', active: true, attrs: { 'data-x': 'a<b' } })),
    '<button type="button" class="chip active" data-x="a&lt;b">Web &quot;only&quot;</button>');
});
