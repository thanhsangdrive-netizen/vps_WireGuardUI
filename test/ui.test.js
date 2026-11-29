'use strict';

// Web UI checks that need no browser:
//   - the palette: no blue or purple anywhere, green only as the online / success tokens (Tailwind
//     classes, hex and rgb colours, SVGs)
//   - every hand-written <button> says its type, so none of them submits a form by accident
//   - the built UI in public/ is complete and works under the server's Content-Security-Policy
// For layout problems (overflow, contrast, overlap) see test/ui-audit.browser.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'web', 'src');
const WEB_PUBLIC = path.join(ROOT, 'web', 'public');
const PUBLIC = path.join(ROOT, 'public');
const rel = (file) => path.relative(ROOT, file).replace(/\\/g, '/');

function files(dir, test) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) return d.name === 'node_modules' ? [] : files(p, test);
    return test(d.name) ? [p] : [];
  });
}

/** Source without comment lines (they may show markup or colours as examples). */
const code = (file) => fs.readFileSync(file, 'utf8').split('\n').map((l) => (/^\s*(\/\/|\*|\/\*)/.test(l) ? '' : l));

// ------------------------------------------------------------------ colours

/** Hue in degrees, saturation and lightness (0..1) of an sRGB colour. */
function hsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s, l };
}

/** 'green', 'blue' (cyan to purple) or null (reds, amber, pink, greys) for a clearly saturated colour. */
function family(r, g, b) {
  const { h, s, l } = hsl(r, g, b);
  if (s < 0.22 || l < 0.08 || l > 0.94) return null; // greys, near black, near white
  if (h > 62 && h <= 165) return 'green';
  if (h > 165 && h < 318) return 'blue';
  return null;
}

// Green means "good" (online, success) and is defined once, as tokens in this file
const GREEN_TOKENS_FILE = path.join(SRC, 'index.css');

function coloursIn(text) {
  const out = [];
  for (const m of text.matchAll(/#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g)) {
    let hex = m[1];
    if (hex.length === 3) hex = [...hex].map((c) => c + c).join('');
    out.push({ text: m[0], rgb: [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) });
  }
  for (const m of text.matchAll(/rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/g)) {
    out.push({ text: m[0], rgb: [Number(m[1]), Number(m[2]), Number(m[3])] });
  }
  return out;
}

test('no blue or purple in the web UI, and green only from the online / success tokens', () => {
  const found = [];
  const palette = /\b(?:bg|text|border|ring|fill|stroke|from|via|to|outline|decoration|shadow|accent|caret|divide|placeholder)-(?:blue|sky|cyan|teal|emerald|green|lime|indigo|violet|purple|fuchsia)-\d{2,3}\b/;
  const sources = [
    ...files(SRC, (n) => /\.(tsx?|jsx?|css)$/.test(n) && !n.endsWith('.d.ts')),
    ...files(WEB_PUBLIC, (n) => /\.(svg|webmanifest|js|html)$/.test(n)),
    path.join(ROOT, 'web', 'index.html'),
    path.join(ROOT, 'web', 'share.html'),
  ];
  assert.ok(sources.length > 40, 'the scan finds the UI sources');
  for (const file of sources) {
    code(file).forEach((line, i) => {
      const where = `${rel(file)}:${i + 1}`;
      const cls = line.match(palette);
      if (cls) found.push(`${where}: ${cls[0]}`);
      for (const c of coloursIn(line)) {
        const f = family(...c.rgb);
        if (f === 'blue' || (f === 'green' && file !== GREEN_TOKENS_FILE)) found.push(`${where}: ${c.text}`);
      }
    });
  }
  assert.deepEqual(found, [], `Use the design tokens (brand, online, success, warning, danger, muted, chart-*, group-*) instead:\n${found.join('\n')}`);
});

test('green in the tokens file is only the online and success tokens', () => {
  const found = [];
  code(GREEN_TOKENS_FILE).forEach((line, i) => {
    if (!coloursIn(line).some((c) => family(...c.rgb) === 'green')) return;
    if (!/^\s*--(online|success(-soft|-border|-foreground)?):/.test(line)) found.push(`web/src/index.css:${i + 1}: ${line.trim()}`);
  });
  assert.deepEqual(found, [], `Green is only for online / success:\n${found.join('\n')}`);
});

test('the colour check itself tells the families apart', () => {
  // Brand reds, amber, pink and greys pass
  for (const hex of ['#88171a', '#c9363c', '#cc8314', '#d6457f', '#78716c', '#ffffff', '#0e0c0c', '#f5b453']) {
    const [c] = coloursIn(hex);
    assert.equal(family(...c.rgb), null, `${hex} should be allowed`);
  }
  // Greens (allowed only as status tokens)
  for (const hex of ['#0ca30c', '#1f9d55', '#15803d', '#5cd18a', '#199e70']) {
    const [c] = coloursIn(hex);
    assert.equal(family(...c.rgb), 'green', `${hex} is green`);
  }
  // Blues and purples are refused everywhere
  for (const hex of ['#2a78d6', '#256abf', '#1baaa0', '#6250d6', '#86b6ef']) {
    const [c] = coloursIn(hex);
    assert.equal(family(...c.rgb), 'blue', `${hex} should be refused`);
  }
});

// ------------------------------------------------------------------ buttons

test('every hand-written <button> has a type', () => {
  const found = [];
  for (const file of files(SRC, (n) => n.endsWith('.tsx'))) {
    if (rel(file).includes('/components/ui/')) continue;
    const src = code(file).join('\n');
    // A tag runs to the first '>' that is not part of an arrow function
    for (const m of src.matchAll(/<button\b((?:=>|[^>])*)>/g)) {
      if (/\btype\s*=/.test(m[1])) continue;
      const line = src.slice(0, m.index).split('\n').length;
      found.push(`${rel(file)}:${line}`);
    }
  }
  assert.deepEqual(found, [], `Add type="button" (or type="submit"):\n${found.join('\n')}`);
});

test('the Button component is a plain button unless it says submit', () => {
  const src = fs.readFileSync(path.join(SRC, 'components', 'ui', 'button.tsx'), 'utf8');
  assert.match(src, /type=\{asChild \? undefined : type \?\? "button"\}/);
});

// ------------------------------------------------------------------ built output

for (const page of ['index.html', 'share.html']) {
  test(`public/${page} is built and fits the Content-Security-Policy`, () => {
    const file = path.join(PUBLIC, page);
    assert.ok(fs.existsSync(file), `public/${page} is missing: run "npm run build" in web/`);
    const html = fs.readFileSync(file, 'utf8');
    // script-src 'self': no inline scripts
    for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
      assert.match(m[1], /\bsrc=/, `inline <script> in public/${page}`);
      assert.equal(m[2].trim(), '', `inline script code in public/${page}`);
    }
    // Every referenced file exists
    const refs = [...html.matchAll(/(?:src|href)="(\/[^"#?]+)"/g)].map((m) => m[1]);
    assert.ok(refs.some((r) => /^\/assets\/.+\.js$/.test(r)), `public/${page} loads no bundle`);
    for (const r of refs) assert.ok(fs.existsSync(path.join(PUBLIC, r)), `public/${page} references a missing ${r}`);
  });
}

test('the service worker caches files that exist', () => {
  const sw = fs.readFileSync(path.join(PUBLIC, 'sw.js'), 'utf8');
  const shell = sw.match(/const SHELL = \[([\s\S]*?)\];/);
  assert.ok(shell, 'sw.js lists its SHELL files');
  for (const m of shell[1].matchAll(/'([^']+)'/g)) {
    assert.ok(fs.existsSync(path.join(PUBLIC, m[1])), `sw.js caches a missing ${m[1]}`);
  }
});
