import { post, del } from '../api.js';
import { html, icon, on, fmtBytes, showMenu, toast, confirmDialog, busy, t, button } from '../ui.js';
import { groupsData, openGroupForm, openClientForm, KIND_META, invalidateGroups } from './client-actions.js';
import { clientTabs } from './clients.js';

const STARTERS = [
  { name: t('People'), kind: 'people', color: 'blue', description: t('Phones and laptops of your team') },
  { name: t('Machines'), kind: 'machines', color: 'aqua', description: t('Servers, NAS and other always-on devices') },
  { name: t('Sites'), kind: 'sites', color: 'violet', description: t('Routers that connect office or home LANs') },
  { name: t('Guests'), kind: 'guests', color: 'yellow', description: t('Temporary access for visitors and contractors') },
];

export async function mount({ root, setHeader, app }) {
  setHeader({
    title: t('Groups'),
    description: t('Sort clients by who or what uses them: people, machines, sites or any team.'),
    actions: button({ label: t('New group'), icon: 'plus', variant: 'primary', compact: true, attrs: { 'data-new-group': true } }),
  });
  document.querySelector('[data-new-group]').addEventListener('click', () => openGroupForm(null, { onSaved: load }));

  let data = null;

  function render() {
    const { groups, ungrouped } = data;
    const totalClients = groups.reduce((a, g) => a + g.clients, 0) + ungrouped;
    const card = (g) => html`<article class="card group-card" style="--gc:var(--cat-${g.color})">
      <div class="group-card-head">
        <span class="group-icon">${icon(KIND_META[g.kind]?.icon || 'clients')}</span>
        <div class="grow" style="min-width:0">
          <h2 class="ellipsis"><a href="#/clients?group=${g.id}">${g.name}</a></h2>
          <div class="muted small">${KIND_META[g.kind]?.label || g.kind}${g.description ? html` · ${g.description}` : ''}</div>
        </div>
        ${button({ label: t('Actions for {name}', { name: g.name }), icon: 'more', variant: 'ghost', size: 'sm', iconOnly: true, attrs: { 'data-menu': g.id } })}
      </div>
      <div class="group-stats">
        <div><span class="stat-num">${g.clients}</span><span class="muted small">${g.clients === 1 ? t('client') : t('clients')}</span></div>
        <div><span class="stat-num">${g.online}</span><span class="muted small"><span class="dot ${g.online ? 'online' : ''}"></span> ${t('online')}</span></div>
        <div><span class="stat-num">${fmtBytes(g.usage30d)}</span><span class="muted small">${t('last 30 days')}</span></div>
      </div>
      <div class="group-card-foot">
        ${button({ href: `#/clients?group=${g.id}`, label: t('View clients'), icon: 'clients', size: 'sm' })}
        ${button({ label: t('Add client'), icon: 'plus', variant: 'ghost', size: 'sm', attrs: { 'data-add': g.id } })}
      </div>
    </article>`;

    root.innerHTML = String(html`
      ${clientTabs('groups', { clients: totalClients, groups: groups.length })}
      ${groups.length ? html`
        <section class="group-grid">
          ${groups.map(card)}
          <article class="card group-card ungrouped">
            <div class="group-card-head"><span class="group-icon">${icon('clients')}</span>
              <div class="grow"><h2><a href="#/clients?group=none">${t('No group')}</a></h2><div class="muted small">${t('Clients not sorted yet')}</div></div></div>
            <div class="group-stats"><div><span class="stat-num">${ungrouped}</span><span class="muted small">${ungrouped === 1 ? t('client') : t('clients')}</span></div></div>
            <div class="group-card-foot">${ungrouped
              ? button({ href: '#/clients?group=none', label: t('Sort them'), icon: 'clients', size: 'sm' })
              : html`<span class="muted small">${icon('check')} ${t('Every client has a group')}</span>`}</div>
          </article>
        </section>`
      : html`<section class="card"><div class="empty" style="padding:40px 18px">
          ${icon('dashboard')}<h3>${t('Organise clients into groups')}</h3>
          <div style="max-width:520px;margin:0 auto 18px">${t('Group by who uses the VPN (people), what uses it (machines, sites) or by team. Groups make filtering, bulk actions and usage reports much easier.')}</div>
          <div class="starter-grid">${STARTERS.map((s, i) => html`<button type="button" class="starter" data-starter="${i}" style="--gc:var(--cat-${s.color})">
            <span class="group-icon">${icon(KIND_META[s.kind].icon)}</span><strong>${s.name}</strong><span class="muted small">${s.description}</span></button>`)}</div>
          <div class="row" style="justify-content:center;gap:10px;margin-top:18px">
            ${button({ label: t('Create all four'), icon: 'plus', variant: 'primary', attrs: { 'data-all-starters': true } })}
            ${button({ label: t('Create a custom group'), attrs: { 'data-custom': true } })}</div>
        </div></section>`}`);
  }

  async function load() {
    invalidateGroups();
    data = await groupsData(true);
    render();
  }

  on(root, 'click', '[data-menu]', (e, b) => {
    const g = data.groups.find((x) => x.id === Number(b.dataset.menu));
    showMenu(b, [
      { label: t('Edit group'), icon: 'edit', onClick: () => openGroupForm(g, { onSaved: load }) },
      { label: t('View clients'), icon: 'clients', onClick: () => { location.hash = `#/clients?group=${g.id}`; } },
      { label: t('Add client'), icon: 'plus', onClick: () => openClientForm(null, { groupId: g.id, onSaved: load }) },
      'sep',
      {
        label: t('Delete group'),
        icon: 'trash',
        danger: true,
        onClick: async () => {
          const ok = await confirmDialog({
            title: t('Delete group "{name}"?', { name: g.name }),
            message: g.clients
              ? (g.clients === 1
                ? t('Its {n} client keep working and simply become ungrouped.', { n: g.clients })
                : t('Its {n} clients keep working and simply become ungrouped.', { n: g.clients }))
              : t('The group is empty. Nothing else changes.'),
            confirmLabel: t('Delete group'),
            danger: true,
          });
          if (!ok) return;
          try {
            await del(`/api/groups/${g.id}`);
            toast(t('Group "{name}" deleted', { name: g.name }));
            load();
          } catch (err) {
            toast(err.message, 'error');
          }
        },
      },
    ]);
  });
  on(root, 'click', '[data-add]', (e, b) => openClientForm(null, { groupId: Number(b.dataset.add), onSaved: load }));
  on(root, 'click', '[data-custom]', () => openGroupForm(null, { onSaved: load }));
  on(root, 'click', '[data-starter]', async (e, b) => {
    try {
      await busy(b, () => post('/api/groups', STARTERS[Number(b.dataset.starter)]));
      load();
    } catch (err) {
      toast(err.message, 'error');
    }
  });
  on(root, 'click', '[data-all-starters]', async (e, b) => {
    await busy(b, async () => {
      for (const s of STARTERS) await post('/api/groups', s).catch(() => {});
    });
    toast(t('Groups created. Now move clients into them'));
    load();
  });

  await load();
  const onChanged = () => load();
  window.addEventListener('app:changed', onChanged);
  return () => window.removeEventListener('app:changed', onChanged);
}
