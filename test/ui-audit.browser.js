// Button and layout audit for the web UI. Runs in the browser, not under `npm test`.
//
// How to use:
//   1. npm run demo, open http://localhost:51821 and sign in (admin / admin).
//   2. Open DevTools > Console, paste this whole file and press Enter.
//   3. Run checks:
//        __audit()                       // the current page; returns { count, issues }
//        __audit(__top())                // only the open dialog or menu
//        await __routes(['/dashboard', '/clients', '/networks', '/settings?section=sso'])
//        await __step('#/clients', '[data-new]')          // open a dialog, then audit it
//   Repeat in dark mode (DevTools > Rendering > prefers-color-scheme) and at phone width.
//
// What it flags, for every visible button, .btn, .chip and [role=button]:
//   no accessible name, content overflowing the button, a button cut off or scrolled out of view,
//   tap targets under 24px, a type-less button inside a form, button icons that are not 16px,
//   stick out, sit off-centre or have another colour than the label, text contrast under 4.5:1,
//   buttons overlapping each other, buttons of different heights in one row,
//   and the whole page scrolling sideways.
// Some findings are by design (a sideways-scrolling filter row on phones, icons stacked above a
// label on purpose); read each one before changing code.

window.__audit = function audit(scope = document) {
  const parse = (c) => {
    const srgb = c.startsWith('color(srgb');
    const m = c.replace(/^color\(srgb/, '').match(/[\d.]+/g);
    if (!m) return null;
    let [r, g, b, a = 1] = m.map(Number);
    if (srgb) { r *= 255; g *= 255; b *= 255; }
    return { r, g, b, a };
  };
  const lum = ({ r, g, b }) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  const bgOf = (el) => {
    const stack = [];
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const c = parse(getComputedStyle(n).backgroundColor);
      if (c && c.a > 0) { stack.push(c); if (c.a >= 1) break; }
    }
    let base = dark ? { r: 20, g: 20, b: 20 } : { r: 255, g: 255, b: 255 };
    for (let i = stack.length - 1; i >= 0; i--) {
      const c = stack[i];
      base = { r: c.r * c.a + base.r * (1 - c.a), g: c.g * c.a + base.g * (1 - c.a), b: c.b * c.a + base.b * (1 - c.a) };
    }
    return base;
  };
  const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && !el.closest('[hidden]');
  };
  const scroller = (el) => {
    for (let n = el.parentElement; n; n = n.parentElement) {
      const o = getComputedStyle(n).overflowX;
      if (o === 'auto' || o === 'scroll') return n;
    }
    return null;
  };
  const label = (el) => (el.innerText || el.textContent || el.getAttribute('aria-label') || el.getAttribute('title') || '')
    .trim().replace(/\s+/g, ' ').slice(0, 40);

  const els = [...scope.querySelectorAll('button, a.btn, [role="button"], .btn, .chip, .gfilter')].filter(visible);
  const issues = [];
  const vw = document.documentElement.clientWidth;
  for (const el of els) {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    const name = label(el);
    const id = `[${(typeof el.className === 'string' && el.className) || el.tagName.toLowerCase()}] "${name}"`;
    if (!name) issues.push(`${id} no accessible name`);
    if (el.scrollWidth > el.clientWidth + 1) issues.push(`${id} content overflows (${el.scrollWidth}>${el.clientWidth})`);
    const sc = scroller(el);
    const box = sc ? sc.getBoundingClientRect() : { left: 0, right: vw };
    if (r.right > Math.min(vw, box.right) + 0.5 || r.left < Math.max(0, box.left) - 0.5) {
      issues.push(`${id} cut off or scrolled out of view (${Math.round(r.left)}..${Math.round(r.right)} of ${Math.round(Math.min(vw, box.right))})`);
    }
    if ((r.height < 24 || r.width < 24) && !el.closest('.seg,.menu,.copyable,.legend,.netmap,.chips') && el.tagName !== 'A') {
      issues.push(`${id} small target ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    if (el.tagName === 'BUTTON' && !el.hasAttribute('type') && el.closest('form')) issues.push(`${id} type-less button inside a form`);
    for (const svg of el.querySelectorAll('svg.icon')) {
      const ir = svg.getBoundingClientRect();
      if (!ir.width) continue;
      if (el.classList.contains('btn') && (ir.width > 18 || ir.height > 18)) issues.push(`${id} icon ${Math.round(ir.width)}px`);
      if (ir.left < r.left - 0.5 || ir.right > r.right + 0.5 || ir.top < r.top - 0.5 || ir.bottom > r.bottom + 0.5) issues.push(`${id} icon sticks out`);
      const dy = Math.abs((ir.top + ir.bottom) / 2 - (r.top + r.bottom) / 2);
      if (r.height < 48 && dy > 2) issues.push(`${id} icon off-centre ${dy.toFixed(1)}px`);
      if (el.classList.contains('btn') && getComputedStyle(svg).color !== s.color) issues.push(`${id} icon colour differs from text`);
    }
    if (!el.disabled && (el.innerText || '').trim()) {
      const fg = parse(s.color);
      if (fg) { const cr = contrast(fg, bgOf(el)); if (cr < 4.5) issues.push(`${id} text contrast ${cr.toFixed(2)}`); }
    }
  }
  for (let i = 0; i < els.length; i++) {
    for (let j = i + 1; j < els.length; j++) {
      const a = els[i]; const b = els[j];
      if (a.contains(b) || b.contains(a)) continue;
      const ra = a.getBoundingClientRect(); const rb = b.getBoundingClientRect();
      const ox = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
      const oy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
      if (ox > 1 && oy > 1) issues.push(`overlap: "${label(a)}" / "${label(b)}"`);
      if (a.parentElement === b.parentElement && a.classList.contains('btn') && b.classList.contains('btn')
        && Math.abs(ra.top - rb.top) < 4 && Math.abs(ra.height - rb.height) > 1) {
        issues.push(`uneven heights: "${label(a)}" ${Math.round(ra.height)} vs "${label(b)}" ${Math.round(rb.height)}`);
      }
    }
  }
  const d = document.documentElement;
  if (d.scrollWidth > d.clientWidth + 1) issues.push(`PAGE scrolls sideways (${d.scrollWidth} > ${d.clientWidth})`);
  return { count: els.length, issues: [...new Set(issues)] };
};

/** The open dialog, else the open menu. */
window.__top = () => [...document.querySelectorAll('.modal-backdrop .modal')].pop() || [...document.querySelectorAll('.menu')].pop();
/** Close every dialog and menu without running their actions. Escape first, so the app's own
    menu state is reset too (removing a menu element alone leaves it marked as open). */
window.__clean = () => {
  for (let i = 0; i < 3; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.querySelectorAll('.modal-backdrop').forEach((b) => b.remove());
  document.querySelectorAll('.menu').forEach((m) => m.remove());
  document.body.classList.remove('modal-open');
};
window.__wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Go to a route, click something (opens a dialog or menu), optionally do more, then audit what opened. */
window.__step = async (hash, selector, then) => {
  window.__clean();
  if (hash && location.hash !== hash) { location.hash = hash; await window.__wait(900); }
  const el = document.querySelector(selector);
  if (!el) return `NOT FOUND ${selector}`;
  el.click();
  await window.__wait(500);
  if (then) await then();
  const a = window.__audit(window.__top() || document);
  return a.count + (a.issues.length ? `: ${a.issues.join(' | ')}` : ' OK');
};
/** Audit a list of routes; returns { route: summary }. */
window.__routes = async (list) => {
  const out = {};
  for (const r of list) {
    window.__clean();
    location.hash = `#${r}`;
    await window.__wait(1000);
    const a = window.__audit();
    out[r] = a.count + (a.issues.length ? `: ${a.issues.slice(0, 12).join(' | ')}${a.issues.length > 12 ? ` (+${a.issues.length - 12})` : ''}` : ' OK');
  }
  return out;
};
