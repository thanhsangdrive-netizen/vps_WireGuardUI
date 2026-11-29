import { get, post } from '../api.js';
import { html, icon, button, on, fmtBytes, fmtRate, showMenu, toast, debounce, confirmDialog, busy, t, tServer } from '../ui.js';
import { sparkline, meter } from '../charts.js';
import { avatar } from './common.js';
import {
  openClientForm, openConnect, clientMenuItems, statusHtml, clientStatus, clientBadges, toggleClient,
  interfaces, groupsData, groupChip, invalidateGroups,
} from './client-actions.js';

const FILTERS = [
  { key: 'all', label: t('All') },
  { key: 'online', label: t('Online') },
  { key: 'offline', label: t('Offline') },
  { key: 'disabled', label: t('Disabled') },
];

const SORTS = {
  name: { label: t('Name'), fn: (a, b) => a.name.localeCompare(b.name) },
  group: { label: t('Group'), fn: (a, b) => (a.groupName || '~').localeCompare(b.groupName || '~') || a.name.localeCompare(b.name) },
  usage: { label: t('Most traffic'), fn: (a, b) => b.totalDown + b.totalUp - (a.totalDown + a.totalUp) },
  seen: { label: t('Last seen'), fn: (a, b) => (b.online - a.online) || (b.lastHandshake || 0) - (a.lastHandshake || 0) },
  rate: { label: t('Current speed'), fn: (a, b) => b.downRate + b.upRate - (a.downRate + a.upRate) },
  created: { label: t('Newest'), fn: (a, b) => b.createdAt - a.createdAt },
};

const PAGE_SIZE = 25;

/* Only the sort order is remembered between visits. The status, network and group filters live in
   the URL: a filter remembered from an earlier visit used to open the page on an empty list. */
function loadSort() {
  try {
    const { sort } = JSON.parse(localStorage.getItem('wgui-clients') || '{}');
    return SORTS[sort] ? sort : 'name';
  } catch { return 'name'; }
}
function saveSort(sort) {
  try { localStorage.setItem('wgui-clients', JSON.stringify({ sort })); } catch { /* ignore */ }
}

/** Tabs shared by the Clients and Groups pages. */
export function clientTabs(active, { clients = null, groups = null } = {}) {
  return html`<nav class="page-tabs" aria-label="${t('Clients sections')}">
    <a href="#/clients" class="${active === 'clients' ? 'active' : ''}" ${active === 'clients' ? html`aria-current="page"` : ''}>${icon('clients')}${t('All clients')}${clients !== null ? html` <span class="count">${clients}</span>` : ''}</a>
    <a href="#/groups" class="${active === 'groups' ? 'active' : ''}" ${active === 'groups' ? html`aria-current="page"` : ''}>${icon('dashboard')}${t('Groups')}${groups !== null ? html` <span class="count">${groups}</span>` : ''}</a>
  </nav>`;
}

export async function mount({ root, setHeader, query, app }) {
  const prefs = {
    filter: FILTERS.some((f) => f.key === query.filter) ? query.filter : 'all',
    sort: loadSort(),
    iface: query.iface || 'all',
    group: query.group || 'all',
  };
  saveSort(prefs.sort); // drops a filter saved by older versions
  let q = '';
  let page = 0;
  let clients = [];
  let gd = await groupsData(true);
  const selected = new Set();
  const ifs = await interfaces(true);
  const multi = ifs.length > 1;
  if (!multi || !ifs.some((s) => String(s.id) === String(prefs.iface))) prefs.iface = 'all';

  setHeader({
    title: t('Clients'),
    description: t('Everyone and everything that can connect to your VPN.'),
    actions: button({ label: t('New client'), icon: 'plus', variant: 'primary', compact: true, attrs: { 'data-new': true } }),
  });
  document.querySelector('[data-new]').addEventListener('click', () => openClientForm(null, {
    onSaved: refresh,
    groupId: prefs.group !== 'all' && prefs.group !== 'none' ? prefs.group : null,
  }));

  const ifaceSelect = multi
    ? html`<select class="select" data-iface style="width:auto;height:34px" aria-label="${t('Network')}">
        <option value="all">${t('All networks')}</option>${ifs.map((s) => html`<option value="${s.id}">${s.iface} (${s.network})</option>`)}</select>`
    : '';

  root.innerHTML = String(html`
    <div data-tabs></div>
    <div class="toolbar">
      <div class="search">${icon('search')}<input class="input" type="search" placeholder="${t('Search name, IP, note…  ( / )')}" data-q data-search aria-label="${t('Search clients')}"></div>
      <div class="seg" role="tablist" data-filters>${FILTERS.map((f) => html`<button type="button" role="tab" data-filter="${f.key}">${f.label} <span class="muted" data-count="${f.key}"></span></button>`)}</div>
      ${ifaceSelect}
      <span class="grow"></span>
      <label class="row small text-2">${t('Sort')}
        <select class="select" data-sort style="width:auto;height:34px">${Object.entries(SORTS).map(([k, s]) => html`<option value="${k}">${s.label}</option>`)}</select>
      </label>
    </div>
    <div class="group-filter" data-groups role="toolbar" aria-label="${t('Filter by group')}"></div>
    <div class="card" data-list></div>
    <div class="bulk-bar" data-bulk hidden></div>`);

  const $ = (s) => root.querySelector(s);
  /** Keep the filters in the address, so a reload or a shared link shows the same list. */
  const syncUrl = () => {
    if (!/^#\/clients(\?|$)/.test(location.hash)) return; // the user already moved on to another page
    const p = new URLSearchParams();
    for (const k of ['filter', 'group', 'iface']) if (prefs[k] !== 'all') p.set(k, prefs[k]);
    const qs = p.toString();
    history.replaceState(null, '', `#/clients${qs ? `?${qs}` : ''}`);
  };
  syncUrl();
  $('[data-sort]').value = prefs.sort;
  if (multi) {
    $('[data-iface]').value = prefs.iface;
    $('[data-iface]').addEventListener('change', (e) => { prefs.iface = e.target.value; page = 0; syncUrl(); render(); });
  }
  $('[data-q]').addEventListener('input', debounce((e) => { q = e.target.value.trim().toLowerCase(); page = 0; render(); }, 120));
  $('[data-sort]').addEventListener('change', (e) => { prefs.sort = e.target.value; saveSort(prefs.sort); render(); });
  on($('[data-filters]'), 'click', '[data-filter]', (e, b) => { prefs.filter = b.dataset.filter; page = 0; syncUrl(); render(); });
  on($('[data-groups]'), 'click', '[data-group]', (e, b) => {
    prefs.group = b.dataset.group;
    page = 0;
    syncUrl();
    render();
  });

  const list = $('[data-list]');
  on(list, 'click', '[data-act]', async (e, b) => {
    e.stopPropagation();
    const c = clients.find((x) => x.id === Number(b.dataset.id));
    if (!c) return;
    if (b.dataset.act === 'qr') openConnect(c);
    if (b.dataset.act === 'more') showMenu(b, clientMenuItems(c, { onChange: refresh, onDeleted: refresh }));
  });
  on(list, 'change', '[data-toggle]', async (e, input) => {
    const c = clients.find((x) => x.id === Number(input.dataset.toggle));
    input.disabled = true;
    try {
      await toggleClient(c, input.checked);
      await refresh();
    } catch (err) {
      input.checked = !input.checked;
      toast(err.message, 'error');
    } finally {
      input.disabled = false;
    }
  });
  on(list, 'change', '[data-select]', (e, input) => {
    const id = Number(input.dataset.select);
    if (input.checked) selected.add(id); else selected.delete(id);
    renderBulk();
    syncSelectAll();
  });
  on(list, 'change', '[data-select-all]', (e, input) => {
    for (const c of pageRows()) { if (input.checked) selected.add(c.id); else selected.delete(c.id); }
    render();
  });
  on(list, 'click', '[data-page]', (e, b) => { page = Number(b.dataset.page); render(); list.scrollIntoView({ block: 'start' }); });
  on(list, 'click', '[data-href]', (e, row) => {
    if (e.target.closest('button, a, input, label, .menu')) return;
    location.hash = row.dataset.href;
  });

  function matches(c) {
    if (prefs.iface !== 'all' && String(c.interfaceId) !== String(prefs.iface)) return false;
    if (prefs.group === 'none' && c.groupId) return false;
    if (prefs.group !== 'all' && prefs.group !== 'none' && String(c.groupId) !== String(prefs.group)) return false;
    if (prefs.filter === 'online' && !c.online) return false;
    if (prefs.filter === 'offline' && (c.online || !c.enabled)) return false;
    if (prefs.filter === 'disabled' && c.enabled) return false;
    if (!q) return true;
    return [c.name, c.note, c.address, c.address6, c.endpoint, c.routedIps, c.interfaceName, c.groupName]
      .some((v) => v && String(v).toLowerCase().includes(q));
  }

  let filtered = [];
  const pageRows = () => filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  function syncSelectAll() {
    const all = list.querySelector('[data-select-all]');
    if (!all) return;
    const rows = pageRows();
    const n = rows.filter((c) => selected.has(c.id)).length;
    all.checked = n > 0 && n === rows.length;
    all.indeterminate = n > 0 && n < rows.length;
  }

  function renderGroups() {
    const count = (fn) => clients.filter(fn).length;
    const chip = (key, label, n, color = null) => html`<button type="button" class="gfilter ${String(prefs.group) === String(key) ? 'active' : ''}" data-group="${key}" aria-pressed="${String(prefs.group) === String(key)}">
      ${color ? html`<span class="gdot" style="background:var(--cat-${color})"></span>` : ''}${label}<span class="count">${n}</span></button>`;
    $('[data-groups]').innerHTML = String(html`
      ${chip('all', t('All groups'), clients.length)}
      ${gd.groups.map((g) => chip(g.id, g.name, count((c) => c.groupId === g.id), g.color))}
      ${chip('none', t('No group'), count((c) => !c.groupId))}
      <a class="gfilter ghost" href="#/groups">${icon('settings')}${t('Manage groups')}</a>`);
  }

  function renderBulk() {
    for (const id of [...selected]) if (!clients.some((c) => c.id === id)) selected.delete(id);
    const bar = $('[data-bulk]');
    bar.hidden = !selected.size;
    if (!selected.size) return;
    bar.innerHTML = String(html`
      <strong>${t('{n} selected', { n: selected.size })}</strong>
      <span class="grow"></span>
      ${button({ label: t('Move to group'), icon: 'dashboard', size: 'sm', attrs: { 'data-bulk-act': 'group' } })}
      ${button({ label: t('Enable'), icon: 'power', size: 'sm', attrs: { 'data-bulk-act': 'enable' } })}
      ${button({ label: t('Disable'), icon: 'ban', size: 'sm', attrs: { 'data-bulk-act': 'disable' } })}
      ${button({ label: t('Delete'), icon: 'trash', variant: 'danger', size: 'sm', attrs: { 'data-bulk-act': 'delete' } })}
      ${button({ label: t('Clear selection'), icon: 'x', variant: 'ghost', size: 'sm', iconOnly: true, attrs: { 'data-bulk-act': 'clear' } })}`);
  }

  async function runBulk(action, extra = {}, btn = null) {
    const ids = [...selected];
    try {
      const res = await busy(btn, () => post('/api/clients/bulk', { ids, action, ...extra }));
      const v = { n: res.done };
      if (res.skipped.length) {
        Object.assign(v, { skipped: res.skipped.length, reason: tServer(res.skipped[0].reason) });
        toast({
          enable: t('{n} enabled, {skipped} skipped: {reason}', v),
          disable: t('{n} disabled, {skipped} skipped: {reason}', v),
          delete: t('{n} deleted, {skipped} skipped: {reason}', v),
          group: t('{n} moved, {skipped} skipped: {reason}', v),
        }[action], 'warning', 7000);
      } else if (res.warning) toast(tServer(res.warning), 'warning', 7000);
      else {
        const one = res.done === 1;
        toast({
          enable: one ? t('{n} client enabled', v) : t('{n} clients enabled', v),
          disable: one ? t('{n} client disabled', v) : t('{n} clients disabled', v),
          delete: one ? t('{n} client deleted', v) : t('{n} clients deleted', v),
          group: one ? t('{n} client moved', v) : t('{n} clients moved', v),
        }[action]);
      }
      selected.clear();
      invalidateGroups();
      gd = await groupsData(true);
      await refresh();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  on($('[data-bulk]'), 'click', '[data-bulk-act]', async (e, b) => {
    const action = b.dataset.bulkAct;
    if (action === 'clear') { selected.clear(); render(); return; }
    if (action === 'group') {
      showMenu(b, [
        { header: t('Move to group') },
        ...gd.groups.map((g) => ({ label: g.name, icon: 'dashboard', onClick: () => runBulk('group', { groupId: g.id }) })),
        'sep',
        { label: t('No group'), icon: 'x', onClick: () => runBulk('group', { groupId: null }) },
      ], { align: 'start' });
      return;
    }
    if (action === 'delete') {
      const n = selected.size;
      const ok = await confirmDialog({
        title: n === 1 ? t('Delete {n} client?', { n }) : t('Delete {n} clients?', { n }),
        message: t('These devices lose VPN access immediately. Traffic history stays in analytics. This cannot be undone.'),
        confirmLabel: t('Delete {n}', { n }),
        danger: true,
        typeToConfirm: n > 1 ? 'delete' : null,
      });
      if (!ok) return;
    }
    runBulk(action, {}, b);
  });

  function render() {
    for (const b of root.querySelectorAll('[data-filter]')) b.classList.toggle('active', b.dataset.filter === prefs.filter);
    const counts = {
      all: clients.length,
      online: clients.filter((c) => c.online).length,
      offline: clients.filter((c) => c.enabled && !c.online).length,
      disabled: clients.filter((c) => !c.enabled).length,
    };
    for (const [k, v] of Object.entries(counts)) {
      const el = root.querySelector(`[data-count="${k}"]`);
      if (el) el.textContent = v;
    }
    $('[data-tabs]').innerHTML = String(clientTabs('clients', { clients: clients.length, groups: gd.groups.length }));
    renderGroups();
    renderBulk();

    if (!clients.length) {
      list.innerHTML = String(html`<div class="empty" style="padding:56px 18px">${icon('clients')}<h3>${t('No clients yet')}</h3>
        <div style="margin-bottom:16px">${t('Create one for each phone, laptop, server or router that should use the VPN.')}</div>
        ${button({ label: t('Create your first client'), icon: 'plus', variant: 'primary', attrs: { 'data-empty-new': true } })}</div>`);
      list.querySelector('[data-empty-new]').addEventListener('click', () => openClientForm(null, { onSaved: refresh }));
      return;
    }
    filtered = clients.filter(matches).sort(SORTS[prefs.sort]?.fn || SORTS.name.fn);
    const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    page = Math.min(page, pages - 1);
    if (!filtered.length) {
      list.innerHTML = String(html`<div class="empty">${icon('search')}<h3>${t('No clients match')}</h3>
        <div>${t('Try another search or filter.')}</div>
        <div class="empty-actions">${button({ label: t('Clear filters'), size: 'sm', attrs: { 'data-reset-filters': true } })}</div></div>`);
      list.querySelector('[data-reset-filters]').addEventListener('click', () => {
        Object.assign(prefs, { filter: 'all', group: 'all', iface: 'all' });
        q = '';
        $('[data-q]').value = '';
        if (multi) $('[data-iface]').value = 'all';
        syncUrl();
        render();
      });
      return;
    }
    const rows = pageRows();

    const usage = (c) => html`
      <div class="num nowrap">${fmtBytes(c.totalDown + c.totalUp)}</div>
      ${c.quotaBytes ? html`<div style="margin-top:4px;min-width:130px">${meter(c.quotaUsed, c.quotaBytes, { label: false })}<div class="muted" style="font-size:11.5px;margin-top:2px">${c.quotaPeriod === 'monthly' ? t('{used} / {total} monthly', { used: fmtBytes(c.quotaUsed), total: fmtBytes(c.quotaBytes) }) : `${fmtBytes(c.quotaUsed)} / ${fmtBytes(c.quotaBytes)}`}</div></div>` : html`<div class="muted small">↓ ${fmtBytes(c.totalDown)} · ↑ ${fmtBytes(c.totalUp)}</div>`}`;
    const seen = (c) => {
      const st = clientStatus(c);
      return html`${statusHtml(c)}<div class="muted small ellipsis seen-detail">${c.online ? (c.endpoint ? c.endpoint.replace(/:\d+$/, '') : '') : st.detail || (c.enabled ? t('Waiting for first handshake') : '')}</div>`;
    };
    const liveCell = (c) => html`<div class="live-cell">
      <div class="spark-box">${sparkline((c.history || []).map((h) => h[1] + h[2]), { color: c.online ? 'var(--down)' : 'var(--axis)' })}</div>
      <div class="rates"><span class="r"><span class="swatch sw-down"></span>${fmtRate(c.downRate)}</span><span class="r"><span class="swatch sw-up"></span>${fmtRate(c.upRate)}</span></div></div>`;
    const actions = (c) => html`<div class="row-actions">
      ${c.keyMode === 'device'
        ? button({ label: t('Config template for {name}', { name: c.name }), icon: 'file', variant: 'ghost', size: 'sm', iconOnly: true, attrs: { 'data-act': 'qr', 'data-id': c.id, title: t('Config template (device keeps its own key)') } })
        : button({ label: t('Show QR code for {name}', { name: c.name }), icon: 'qr', variant: 'ghost', size: 'sm', iconOnly: true, attrs: { 'data-act': 'qr', 'data-id': c.id, title: t('Connect device (QR code)') } })}
      ${button({ label: t('Download config for {name}', { name: c.name }), icon: 'download', variant: 'ghost', size: 'sm', iconOnly: true, href: `/api/clients/${c.id}/config`, cls: 'dl-btn', attrs: { download: true, title: t('Download config') } })}
      ${button({ label: t('More actions for {name}', { name: c.name }), icon: 'more', variant: 'ghost', size: 'sm', iconOnly: true, attrs: { 'data-act': 'more', 'data-id': c.id, title: t('More actions') } })}
    </div>`;
    const toggle = (c) => html`<label class="switch" title="${c.enabled ? t('Enabled') : t('Disabled')}"><input type="checkbox" data-toggle="${c.id}" ${c.enabled ? 'checked' : ''} aria-label="${t('Enable {name}', { name: c.name })}"><span class="track"></span></label>`;
    const check = (c) => html`<input type="checkbox" class="check" data-select="${c.id}" ${selected.has(c.id) ? 'checked' : ''} aria-label="${t('Select {name}', { name: c.name })}">`;
    const nameCell = (c) => html`<div class="client-name">${avatar(c)}<div class="names">
      <div class="row" style="gap:6px"><a class="title" href="#/clients/${c.id}">${c.name}</a>${clientBadges(c)}</div>
      <div class="note">${groupChip(c.groupName, c.groupColor, { small: true })}${c.note ? html`<span class="ellipsis">${c.note}</span>` : ''}</div></div></div>`;

    const pager = filtered.length > PAGE_SIZE ? html`<div class="pager">
      <span class="muted small">${t('Showing {from}–{to} of {total}', { from: page * PAGE_SIZE + 1, to: Math.min(filtered.length, (page + 1) * PAGE_SIZE), total: filtered.length })}</span>
      <span class="grow"></span>
      ${button({ label: t('Previous page'), icon: 'chevronLeft', size: 'sm', iconOnly: true, attrs: { 'data-page': page - 1, disabled: page === 0 } })}
      <span class="small num">${page + 1} / ${pages}</span>
      ${button({ label: t('Next page'), icon: 'chevronRight', size: 'sm', iconOnly: true, attrs: { 'data-page': page + 1, disabled: page >= pages - 1 } })}
    </div>` : '';

    list.innerHTML = String(html`
      <div class="table-wrap client-table"><table class="table">
        <thead><tr>
          <th class="check-col"><input type="checkbox" class="check" data-select-all aria-label="${t('Select all on this page')}"></th>
          <th>${t('Client')}</th><th>${t('Address')}</th><th>${t('Status')}</th><th>${t('Usage')}</th><th class="col-live">${t('Live')}</th><th>${t('On')}</th><th class="col-actions"><span class="sr-only">${t('Actions')}</span></th></tr></thead>
        <tbody>${rows.map((c) => html`<tr class="clickable ${selected.has(c.id) ? 'selected' : ''}" data-href="#/clients/${c.id}">
          <td class="check-col">${check(c)}</td>
          <td style="max-width:320px">${nameCell(c)}</td>
          <td>${multi ? html`<span class="badge" style="margin-bottom:3px">${c.interfaceName}</span><br>` : ''}<code>${c.address.split('/')[0]}</code>${c.routedIps ? html`<div class="muted ellipsis" style="font-size:11.5px;max-width:170px" title="${c.routedIps}">+ ${c.routedIps}</div>` : ''}${c.address6 ? html`<div class="muted" style="font-size:11.5px"><code>${c.address6.split('/')[0]}</code></div>` : ''}</td>
          <td>${seen(c)}</td>
          <td>${usage(c)}</td>
          <td class="col-live">${liveCell(c)}</td>
          <td>${toggle(c)}</td>
          <td class="col-actions">${actions(c)}</td>
        </tr>`)}</tbody>
      </table></div>
      <div class="client-cards list">${rows.map((c) => html`<div class="list-item ${selected.has(c.id) ? 'selected' : ''}" data-href="#/clients/${c.id}" style="flex-wrap:wrap;cursor:pointer">
        ${check(c)}<div class="grow">${nameCell(c)}</div>${toggle(c)}
        <div class="card-meta">
          <div class="grow">${seen(c)}</div>
          <div class="small num">${fmtBytes(c.totalDown + c.totalUp)}</div>
          ${actions(c)}
        </div>
      </div>`)}</div>
      ${pager}`);
    syncSelectAll();
  }

  async function refresh() {
    clients = await get('/api/clients');
    render();
  }

  await refresh();
  const onChanged = async () => { gd = await groupsData(true); refresh(); };
  window.addEventListener('app:changed', onChanged);
  const timer = setInterval(() => {
    // Don't re-render under an open menu/dialog or while the user is selecting rows
    if (!document.hidden && !document.querySelector('.menu, .modal-backdrop') && !selected.size) refresh().catch(() => {});
  }, 5000);
  return () => {
    clearInterval(timer);
    window.removeEventListener('app:changed', onChanged);
  };
}
