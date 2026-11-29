// Rendering helpers shared by several views.

import { html, icon, fmtBytes, fmtDateTime, fmtDuration, timeAgo, initials, t, tServer } from '../ui.js';

const EVENT_STYLE = {
  group: ['dashboard', 'accent'],
  'client.create': ['plus', 'accent'],
  'client.delete': ['trash', 'critical'],
  'client.enable': ['power', 'good'],
  'client.disable': ['ban', 'warning'],
  'client.update': ['edit', ''],
  'client.keys': ['key', 'warning'],
  'client.quota': ['gauge', ''],
  'client.share': ['link', 'accent'],
  'client.exit': ['globe', 'warning'],
  'auth.login': ['user', ''],
  'auth.fail': ['lock', 'critical'],
  'auth.password': ['lock', ''],
  'auth.2fa': ['shield', 'accent'],
  'auth.sso': ['key', 'accent'],
  auth: ['user', ''],
  settings: ['settings', 'accent'],
  server: ['server', ''],
  'server.update': ['refresh', 'accent'],
  'backup.export': ['database', ''],
  'backup.restore': ['database', 'warning'],
  'monitor.settings': ['eye', 'accent'],
  'monitor.export': ['download', ''],
  'block.add': ['ban', 'warning'],
  'block.allow': ['check', 'good'],
  'block.remove': ['trash', ''],
  block: ['ban', ''],
};

/** [icon, tone] for an activity log entry. */
export const eventStyle = (type) => EVENT_STYLE[type] || EVENT_STYLE[String(type).split('.')[0]] || ['info', ''];

export function eventItem(e, { link = true } = {}) {
  const [ic, tone] = eventStyle(e.type);
  const systemDisable = e.type === 'client.disable' && e.actor === 'system';
  const text = tServer(e.message);
  const msg = link && e.clientId && !e.type.endsWith('delete')
    ? html`<a href="#/clients/${e.clientId}" style="color:inherit">${text}</a>`
    : text;
  return html`<div class="list-item">
    <span class="ev-icon ${systemDisable ? 'critical' : tone}">${icon(ic)}</span>
    <div class="grow"><div class="ellipsis" title="${text}">${msg}</div>
      <div class="meta">${timeAgo(e.ts)}${e.actor ? html` · ${e.actor === 'system' ? t('automatic') : e.actor}` : ''}</div></div>
  </div>`;
}

export function eventList(events, empty = t('No activity yet')) {
  if (!events.length) return html`<div class="empty">${icon('activity')}<div>${empty}</div></div>`;
  return html`<div class="list">${events.map((e) => eventItem(e))}</div>`;
}

export function sessionRows(sessions, { showClient = true } = {}) {
  return sessions.map((s) => {
    const end = s.endedAt || s.lastSeen;
    const live = !s.endedAt;
    return html`<tr>
      ${showClient ? html`<td class="s-client">${s.clientName ? html`<a href="#/clients/${s.clientId}">${s.clientName}</a>` : html`<span class="muted">${t('Deleted client')}</span>`}</td>` : ''}
      <td class="nowrap s-start">${fmtDateTime(s.startedAt)}</td>
      <td class="nowrap s-dur">${live ? html`<span class="status online"><span class="dot online"></span>${t('Connected')}</span>` : fmtDuration(end - s.startedAt)}</td>
      <td class="hide-sm s-from"><code>${s.endpoint ? s.endpoint.replace(/:\d+$/, '') : t('Unknown')}</code></td>
      <td class="num nowrap s-down">${fmtBytes(s.down)}</td>
      <td class="num nowrap s-up">${fmtBytes(s.up)}</td>
    </tr>`;
  });
}

export function sessionTable(sessions, { showClient = true, empty = t('No connections recorded yet') } = {}) {
  if (!sessions.length) return html`<div class="empty">${icon('plug')}<div>${empty}</div></div>`;
  return html`<div class="table-wrap"><table class="table sessions">
    <thead><tr>${showClient ? html`<th>${t('Client')}</th>` : ''}<th>${t('Connected')}</th><th>${t('Duration')}</th><th class="hide-sm">${t('From')}</th><th class="num">${t('Download')}</th><th class="num">${t('Upload')}</th></tr></thead>
    <tbody>${sessionRows(sessions, { showClient })}</tbody>
  </table></div>`;
}

export function avatar(c) {
  return html`<span class="avatar" aria-hidden="true">${initials(c.name)}<span class="dot ${c.online ? 'online' : !c.enabled && c.disabledReason && c.disabledReason !== 'manual' ? 'critical' : ''}"></span></span>`;
}

export function statTile({ label, value, unit = '', sub = '', trend = '', iconName = null }) {
  return html`<div class="card stat">
    <div class="stat-label">${iconName ? icon(iconName) : ''}${label}</div>
    <div class="stat-value">${value}${unit ? html`<small>${unit}</small>` : ''}</div>
    ${sub ? html`<div class="stat-sub">${sub}</div>` : ''}
    ${trend ? html`<div class="stat-trend">${trend}</div>` : ''}
  </div>`;
}

/** Percent change label vs a previous period. Up is neutral for traffic (not good/bad). */
export function deltaHtml(cur, prev) {
  if (!prev) return '';
  const pct = ((cur - prev) / prev) * 100;
  if (!Number.isFinite(pct)) return '';
  return html`<span class="delta flat">${pct >= 0 ? '▲' : '▼'} ${Math.abs(pct).toFixed(pct > -10 && pct < 10 ? 1 : 0)}%</span>`;
}

export const rangeLabel = {
  '1h': t('last hour'),
  '24h': t('last 24 hours'),
  '7d': t('last 7 days'),
  '30d': t('last 30 days'),
  '90d': t('last 90 days'),
};
