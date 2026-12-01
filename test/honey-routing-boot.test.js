'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadConfiguredProfiles, installGuardRules } = require('../server/honey-routing-boot');

test('loads only configured routing profiles and derives guard priority', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wgui-honey-guard-'));
  try {
    const file = path.join(dir, 'profiles.json');
    fs.writeFileSync(file, JSON.stringify([
      { configured: true, subnet: '172.29.10.0/24', priority: 12000, interfaceName: 'wg-honey-r1' },
      { configured: false, subnet: '172.29.11.0/24', priority: 12002, interfaceName: 'wg-honey-r2' },
    ]));
    assert.deepEqual(loadConfiguredProfiles(file), [
      { subnet: '172.29.10.0/24', priority: 12001, interfaceName: 'wg-honey-r1' },
    ]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('boot guard adds a missing unreachable rule once', async () => {
  const calls = [];
  await installGuardRules([{ subnet: '172.29.10.0/24', priority: 12001 }], async (cmd, args) => {
    calls.push([cmd, args]);
    return '';
  });
  assert.deepEqual(calls, [
    ['ip', ['-4', 'rule', 'show']],
    ['ip', ['-4', 'rule', 'add', 'priority', '12001', 'from', '172.29.10.0/24', 'unreachable']],
  ]);
});

test('boot guard refuses to overwrite an occupied rule priority', async () => {
  await assert.rejects(
    installGuardRules([{ subnet: '172.29.10.0/24', priority: 12001 }], async () => '12001: from 172.29.20.0/24 lookup 120\n'),
    /priority 12001 is occupied/,
  );
});

test('boot guard is idempotent when the exact unreachable rule exists', async () => {
  let additions = 0;
  await installGuardRules([{ subnet: '172.29.10.0/24', priority: 12001 }], async (cmd, args) => {
    if (args.join(' ') === '-4 rule show') return '12001: from 172.29.10.0/24 unreachable\n';
    additions++;
    return '';
  });
  assert.equal(additions, 0);
});
