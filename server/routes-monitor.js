'use strict';

// API for the monitoring page: settings, connection history, domains, connections and a
// per-client timeline. Every list takes from/to (ms), client or group, q, limit/offset and
// format=csv for a download.

const { HttpError, send } = require('./http');
const { DAY } = require('./store');
const { parseRuleInput, MAX_RULES } = require('./blocking');

const BYTES_HEADER = 'bytes';

/** "2026-11-28 14:05:09" in the viewer's timezone (tz = Date#getTimezoneOffset minutes). */
function localTime(ts, tz) {
  if (!ts) return '';
  const shift = Number.isFinite(tz) && Math.abs(tz) <= 840 ? -tz * 60_000 : 0;
  return new Date(ts + shift).toISOString().replace('T', ' ').slice(0, 19);
}

/** One CSV cell. Cells that a spreadsheet would run as a formula are prefixed with '. */
function cell(v) {
  if (v === null || v === undefined) return '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const csv = (header, rows) => `﻿${[header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;

function registerMonitorRoutes(router, { store, monitor }) {
  function range(q) {
    const t = Number(q.to) || Date.parse(q.to) || Date.now();
    const f = Number(q.from) || Date.parse(q.from) || t - DAY;
    if (f >= t) throw new HttpError(400, 'The start of the range must be before its end');
    return { from: f, to: t };
  }
  const filters = (q) => ({
    ...range(q),
    clientId: /^\d+$/.test(String(q.client || '')) ? Number(q.client) : null,
    groupId: /^\d+$/.test(String(q.group || '')) ? Number(q.group) : null,
    q: String(q.q || '').trim().slice(0, 200),
    limit: Math.min(500, Math.max(1, Number(q.limit) || 100)),
    offset: Math.max(0, Number(q.offset) || 0),
  });
  const tzOf = (q) => Number(q.tz);

  function download(ctx, kind, header, rows) {
    store.addEvent('monitor.export', `Monitoring ${kind} exported (${rows.length} rows)`, { actor: ctx.user.username });
    const stamp = new Date().toISOString().slice(0, 10);
    send(ctx.res, 200, csv(header, rows), {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="monitor-${kind}-${stamp}.csv"`,
      'Cache-Control': 'no-store',
    });
  }
  const wantsCsv = (q) => q.format === 'csv';
  const exportLimit = (q) => (wantsCsv(q) ? { limit: 100_000, offset: 0 } : {});

  // ------------------------------------------------------------- settings
  router.get('/api/monitor', () => monitor.state());
  router.put('/api/monitor/settings', (ctx) => monitor.update(ctx.body || {}, ctx.user.username));

  // ---------------------------------------------------------------- lists
  router.get('/api/monitor/sessions', (ctx) => {
    const q = ctx.query;
    const r = store.monitorSessions({ ...filters(q), ...exportLimit(q) });
    const rows = r.rows.map((s) => ({
      id: s.id, clientId: s.client_id, clientName: s.client_name, clientDeleted: !!s.deleted,
      startedAt: s.started_at, endedAt: s.ended_at, lastSeen: s.last_seen,
      endpoint: s.endpoint, endpoints: s.endpoints, up: s.rx, down: s.tx,
    }));
    if (!wantsCsv(q)) return { total: r.total, rows };
    const tz = tzOf(q);
    return download(ctx, 'connections', ['client', 'connected', 'disconnected', 'duration_s', 'public_ip', 'all_public_ips', `upload_${BYTES_HEADER}`, `download_${BYTES_HEADER}`],
      rows.map((s) => [
        s.clientName, localTime(s.startedAt, tz), localTime(s.endedAt, tz),
        Math.round(((s.endedAt || s.lastSeen) - s.startedAt) / 1000), s.endpoint,
        [...new Set(s.endpoints.map((e) => e.endpoint))].join(' '), s.up, s.down,
      ]));
  });

  router.get('/api/monitor/domains', (ctx) => {
    const q = ctx.query;
    const by = q.by === 'domain' ? 'domain' : 'base';
    const r = store.monitorDomains({ ...filters(q), by, blocked: q.blocked === '1', ...exportLimit(q) });
    const rows = r.rows.map((d) => ({
      name: d.name, base: d.base || d.name, names: d.names || 1, queries: d.queries, blocked: d.blocked,
      clients: d.clients, firstSeen: d.first_seen, lastSeen: d.last_seen,
    }));
    if (!wantsCsv(q)) return { total: r.total, queries: r.queries, rows };
    const tz = tzOf(q);
    return download(ctx, 'domains', [by === 'domain' ? 'domain' : 'site', 'lookups', 'blocked', 'clients', 'first_seen', 'last_seen'],
      rows.map((d) => [d.name, d.queries, d.blocked, d.clients, localTime(d.firstSeen, tz), localTime(d.lastSeen, tz)]));
  });

  router.get('/api/monitor/domains/clients', (ctx) => {
    const q = ctx.query;
    const name = String(q.name || '').trim().toLowerCase();
    if (!name) throw new HttpError(400, 'Choose a domain');
    return store.monitorDomainClients({ ...range(q), name, by: q.by === 'domain' ? 'domain' : 'base', groupId: filters(q).groupId })
      .map((r) => ({ clientId: r.client_id, clientName: r.client_name, clientDeleted: !!r.deleted, queries: r.queries, firstSeen: r.first_seen, lastSeen: r.last_seen }));
  });

  router.get('/api/monitor/flows', (ctx) => {
    const q = ctx.query;
    const by = ['destination', 'domain', 'port'].includes(q.by) ? q.by : 'destination';
    const r = store.monitorFlows({ ...filters(q), by, proto: String(q.proto || ''), port: q.port ?? null, ...exportLimit(q) });
    const rows = r.rows.map((f) => ({
      proto: f.proto || null, address: f.dst || null, port: f.port ?? null, domain: f.domain || null,
      name: f.name || null, ports: f.ports ? String(f.ports).split(',').map(Number).sort((a, b) => a - b) : null,
      destinations: f.dsts || null, connections: f.conns, up: f.up, down: f.down, clients: f.clients,
      firstSeen: f.first_seen, lastSeen: f.last_seen,
    }));
    if (!wantsCsv(q)) return { total: r.total, up: r.up, down: r.down, connections: r.conns, rows };
    const tz = tzOf(q);
    const head = by === 'domain' ? ['domain_or_address', 'ports', 'addresses']
      : by === 'port' ? ['protocol', 'port', 'addresses'] : ['protocol', 'address', 'port', 'domain'];
    return download(ctx, 'connections-by-' + by, [...head, 'connections', `upload_${BYTES_HEADER}`, `download_${BYTES_HEADER}`, 'clients', 'first_seen', 'last_seen'],
      rows.map((f) => [
        ...(by === 'domain' ? [f.name, (f.ports || []).join(' '), f.destinations]
          : by === 'port' ? [f.proto, f.port, f.destinations] : [f.proto, f.address, f.port, f.domain]),
        f.connections, f.up, f.down, f.clients, localTime(f.firstSeen, tz), localTime(f.lastSeen, tz),
      ]));
  });

  router.get('/api/monitor/timeline', (ctx) => {
    const q = ctx.query;
    if (!/^\d+$/.test(String(q.client || ''))) throw new HttpError(400, 'Choose a client');
    const who = store.clientLabel(q.client);
    if (!who || !who.name) throw new HttpError(404, 'Client not found');
    const items = store.monitorTimeline({ clientId: Number(q.client), ...range(q), limit: wantsCsv(q) ? 1000 : q.limit });
    if (!wantsCsv(q)) return { client: { id: Number(q.client), name: who.name, deleted: !!who.deleted }, items };
    const tz = tzOf(q);
    const detail = (i) => {
      switch (i.kind) {
        case 'connect': return `Connected from ${i.endpoint || 'unknown address'}`;
        case 'disconnect': return `Disconnected after ${Math.round(i.duration / 60000)} min, up ${i.up} B, down ${i.down} B`;
        case 'roam': return `Public IP changed to ${i.endpoint}`;
        case 'event': return `${i.message}${i.actor ? ` (by ${i.actor})` : ''}`;
        case 'dns': return `${i.queries} lookups, ${i.sites} sites: ${(i.top || []).join(', ')}`;
        case 'traffic': return `${i.conns} connections to ${i.destinations} addresses, up ${i.up} B, down ${i.down} B: ${(i.top || []).join(', ')}`;
        default: return '';
      }
    };
    return download(ctx, `timeline-${q.client}`, ['time', 'kind', 'detail'], items.map((i) => [localTime(i.ts, tz), i.kind, detail(i)]));
  });

  router.get('/api/monitor/log', (ctx) => {
    const q = ctx.query;
    const r = store.monitorEvents({ ...filters(q), type: String(q.type || ''), ...exportLimit(q) });
    const rows = r.rows.map((e) => ({ id: e.id, ts: e.ts, type: e.type, message: e.message, clientId: e.client_id, clientName: e.client_name, actor: e.actor }));
    if (!wantsCsv(q)) return { total: r.total, rows };
    const tz = tzOf(q);
    return download(ctx, 'activity-log', ['time', 'type', 'message', 'client', 'by'],
      rows.map((e) => [localTime(e.ts, tz), e.type, e.message, e.clientName || '', e.actor || '']));
  });

  // ------------------------------------------------------------- blocking
  const ruleDto = (r) => ({
    id: r.id, scope: r.scope, targetId: r.scope === 'all' ? null : r.target_id, targetName: r.target_name || null,
    targetGroupId: r.target_group || null, kind: r.kind, value: r.value, action: r.action, note: r.note,
    hits: r.hits, lastHit: r.last_hit, createdAt: r.created_at, createdBy: r.created_by,
  });
  // Written into the activity log, so the English text is matched by the translations
  const whoText = (scope, name) => (scope === 'group' ? `group "${name}"` : scope === 'client' ? `client "${name}"` : 'everyone');
  const listText = (values) => `${values.slice(0, 5).join(', ')}${values.length > 5 ? `, +${values.length - 5}` : ''}`;

  router.get('/api/blocking', () => {
    const st = monitor.state();
    return { rules: store.listBlockRules().map(ruleDto), active: st.blocking, settings: st.settings, simulated: st.simulated };
  });

  router.post('/api/blocking/rules', async (ctx) => {
    const input = parseRuleInput(ctx.body, { store });
    if (store.countBlockRules() + input.items.length > MAX_RULES) throw new HttpError(400, `At most ${MAX_RULES} blocking rules`);
    const ids = store.addBlockRules(input, ctx.user.username);
    const name = input.scope === 'group' ? store.getGroup(input.targetId).name : input.scope === 'client' ? store.getClient(input.targetId).name : '';
    const what = listText(input.items.map((i) => i.value));
    store.addEvent(input.action === 'allow' ? 'block.allow' : 'block.add',
      `${input.action === 'allow' ? 'Allowed' : 'Blocked'} ${what} for ${whoText(input.scope, name)}`,
      { actor: ctx.user.username, clientId: input.scope === 'client' ? input.targetId : null });
    await monitor.reconcile();
    return { added: ids.length, rules: ids.map((id) => ruleDto(store.getBlockRule(id))) };
  });

  router.delete('/api/blocking/rules/:id', async (ctx) => {
    const r = store.getBlockRule(ctx.params.id);
    if (!r) throw new HttpError(404, 'Rule not found');
    store.deleteBlockRule(r.id);
    store.addEvent('block.remove', `Removed the rule to ${r.action} ${r.value} for ${whoText(r.scope, r.target_name || '?')}`,
      { actor: ctx.user.username, clientId: r.scope === 'client' ? r.target_id : null });
    await monitor.reconcile();
    return { ok: true };
  });

  /** Numbers for the tiles at the top of the monitoring page. */
  router.get('/api/monitor/summary', (ctx) => {
    const f = { ...filters(ctx.query), limit: 5, offset: 0 };
    const sessions = store.monitorSessions({ ...f, q: '', limit: 1 });
    const domains = store.monitorDomains({ ...f, q: '' });
    const flows = store.monitorFlows({ ...f, q: '', by: 'domain' });
    return {
      from: f.from, to: f.to,
      sessions: sessions.total,
      sites: domains.total,
      lookups: domains.queries,
      topSites: domains.rows.map((d) => ({ name: d.name, queries: d.queries, clients: d.clients })),
      destinations: flows.total,
      connections: flows.conns,
      up: flows.up,
      down: flows.down,
      topDestinations: flows.rows.map((r) => ({ name: r.name, bytes: r.up + r.down, connections: r.conns })),
    };
  });
}

module.exports = { registerMonitorRoutes, csv, localTime };
