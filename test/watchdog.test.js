'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { statusDto, shortKey, registerWatchdogRoutes } = require('../server/watchdog');
const { HttpError } = require('../server/http');

test('watchdog status masks full peer public keys and summarizes state', () => {
  const key = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const dto = statusDto({
    last_run: '2026-11-30T10:00:00Z',
    server: { hostname: '3xui', host: '203.0.113.10', label: '3xui (203.0.113.10)' },
    peer_names: { wg0: { [key]: 'Fallback Name' } },
    interfaces: { wg0: { [key]: '10.77.0.2/32' } },
    handshakes: { wg0: { [key]: true } },
    handshake_details: { wg0: { [key]: { age: 4 } } },
    containers: { honeygain_r1: { running: true, status: 'Up', networks: ['honey-r1'], image: 'honeygain:latest' } },
    networks: { 'honey-r1': { ip: '203.0.113.4', ok: true, failures: 0, checked_at: 100 } },
    pending_alerts: ['queued'],
  }, [], {
    byIfaceKey: new Map([[`wg0\0${key}`, 'Router1']]),
    byKey: new Map(),
  });
  assert.equal(dto.server.label, '3xui (203.0.113.10)');
  assert.equal(dto.interfaces[0].peerCount, 1);
  assert.equal(dto.interfaces[0].healthyCount, 1);
  assert.equal(dto.interfaces[0].peers[0].name, 'Router1');
  assert.notEqual(dto.interfaces[0].peers[0].key, key);
  assert.equal(JSON.stringify(dto).includes(key), false);
  assert.equal(dto.pendingAlerts, 1);
  assert.equal(dto.containers[0].running, true);
});

test('shortKey returns a shortened key', () => {
  assert.equal(shortKey('123456789012345678901234'), '12345678…901234');
});

test('watchdog action route rejects arbitrary service names before command execution', async () => {
  const handlers = {};
  const router = { get: (path, fn) => { handlers[`GET ${path}`] = fn; }, post: (path, fn) => { handlers[`POST ${path}`] = fn; } };
  registerWatchdogRoutes(router);
  await assert.rejects(
    handlers['POST /api/watchdog/action']({ body: { unit: 'ssh.service', action: 'restart' } }),
    (err) => err instanceof HttpError && err.status === 400,
  );
  await assert.rejects(
    handlers['POST /api/watchdog/action']({ body: { unit: 'wg-peer-telegram.timer', action: 'bash' } }),
    (err) => err instanceof HttpError && err.status === 400,
  );
});
