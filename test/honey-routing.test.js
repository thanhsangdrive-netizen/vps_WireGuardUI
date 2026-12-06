'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseCidr, validateProfile, isDeletableHoneyInterface, mergeAllowedIpList, parseAllowedIpTokens, isProfileRoutingHealthy, buildHoneygainCommand, validateHoneygainDeviceName, formatHoneygainDiagnostics, validateRestartPolicy, resolveContainerRestartPolicy } = require('../server/honey-routing');

test('Docker restart policy defaults to unless-stopped and accepts supported values', () => {
  assert.equal(validateRestartPolicy(undefined), 'unless-stopped');
  for (const value of ['no', 'always', 'unless-stopped', 'on-failure']) assert.equal(validateRestartPolicy(value), value);
  assert.throws(() => validateRestartPolicy('untrusted-command'), /Invalid Docker restart policy/);
});

test('parseCidr canonicalizes network and rejects unsupported prefixes', () => {
  assert.deepEqual(parseCidr('172.30.173.14/24'), {
    cidr: '172.30.173.0/24', network: 0xac1ead00, broadcast: 0xac1eadff,
  });
  assert.equal(parseCidr('172.30.173.0/30'), null);
  assert.equal(parseCidr('999.1.1.1/24'), null);
});

test('validateProfile accepts a valid per-router Docker profile', () => {
  const p = validateProfile({
    name: 'Honey-R3', interfaceName: 'wg-honey-r3', subnet: '172.30.173.0/24',
    gateway: '172.30.173.1', bridgeName: 'br-honey-r3', networkName: 'honey-r3', table: 173,
  });
  assert.equal(p.subnet, '172.30.173.0/24');
  assert.equal(p.priority, 10346);
});

test('validateProfile rejects gateway outside its subnet', () => {
  assert.throws(() => validateProfile({
    name: 'Honey-R3', interfaceName: 'wg-honey-r3', subnet: '172.30.173.0/24',
    gateway: '172.30.174.1', bridgeName: 'br-honey-r3', networkName: 'honey-r3', table: 173,
  }), /Gateway must be a usable IP inside the subnet/);
});

test('Honey server deletion allowlist only permits wg-honey-rN and protects wg0', () => {
  assert.equal(isDeletableHoneyInterface('wg-honey-r1'), true);
  assert.equal(isDeletableHoneyInterface('wg-honey-r7'), true);
  assert.equal(isDeletableHoneyInterface('wg-honey-r250'), true);
  assert.equal(isDeletableHoneyInterface('wg0'), false);
  assert.equal(isDeletableHoneyInterface('wg-honey-r1-extra'), false);
  assert.equal(isDeletableHoneyInterface('../wg-honey-r1'), false);
  assert.equal(isDeletableHoneyInterface('wg-honey-r0'), false);
});


test('mergeAllowedIpList appends default route once and preserves existing peer routes', () => {
  assert.equal(mergeAllowedIpList('10.78.171.2/32', '0.0.0.0/0'), '10.78.171.2/32, 0.0.0.0/0');
  assert.equal(mergeAllowedIpList('10.78.171.2/32, 0.0.0.0/0', '0.0.0.0/0'), '10.78.171.2/32, 0.0.0.0/0');
});


test('Honey router default route is rendered only when explicitly enabled on its peer', () => {
  const { peerAllowedIps } = require('../server/wireguard');
  assert.deepEqual(peerAllowedIps({ address: '10.78.171.2/32', honey_default_route: 1 }), ['10.78.171.2/32', '0.0.0.0/0']);
  assert.deepEqual(peerAllowedIps({ address: '10.78.171.2/32', honey_default_route: 0 }), ['10.78.171.2/32']);
});


test('parseAllowedIpTokens accepts wg show whitespace output and config comma lists', () => {
  assert.deepEqual(parseAllowedIpTokens('10.78.171.2/32 0.0.0.0/0'), ['10.78.171.2/32', '0.0.0.0/0']);
  assert.deepEqual(parseAllowedIpTokens('10.78.171.2/32, 0.0.0.0/0'), ['10.78.171.2/32', '0.0.0.0/0']);
  assert.deepEqual(parseAllowedIpTokens('10.78.171.2/32\t0.0.0.0/0\n'), ['10.78.171.2/32', '0.0.0.0/0']);
});

test('routing health requires interface, Docker network, policy routes, guard and all firewall rules', () => {
  const profile = {
    interfaceName: 'wg-honey-r1',
    subnet: '172.30.171.0/24',
    bridgeName: 'br-honey-r171',
    table: 20171,
    priority: 18342,
  };
  const healthy = {
    interfaceUp: true,
    networkExists: true,
    firewallHealthy: true,
    routes: 'default dev wg-honey-r1 scope link\n172.30.171.0/24 dev br-honey-r171 scope link',
    rules: '18342: from 172.30.171.0/24 lookup 20171\n18343: from 172.30.171.0/24 unreachable',
  };
  assert.equal(isProfileRoutingHealthy(profile, healthy), true);
  assert.equal(isProfileRoutingHealthy(profile, { ...healthy, networkExists: false }), false);
  assert.equal(isProfileRoutingHealthy(profile, { ...healthy, firewallHealthy: false }), false);
  assert.equal(isProfileRoutingHealthy(profile, { ...healthy, rules: '18342: from 172.30.171.0/24 lookup 20171' }), false);
  assert.equal(isProfileRoutingHealthy(profile, { ...healthy, routes: 'default dev eth0' }), false);
});

test('Honeygain command includes device name and required authentication arguments', () => {
  assert.deepEqual(buildHoneygainCommand({
    email: 'user@example.com', password: 'secret', deviceName: 'honey-r1', command: ['-some-option'],
  }), ['-tou-accept', '-email', 'user@example.com', '-pass', 'secret', '-device', 'honey-r1', '-some-option']);
});

test('Honeygain command rejects missing device name and reserved argument overrides', () => {
  assert.throws(() => buildHoneygainCommand({ email: 'u@example.com', password: 'secret', deviceName: '' }), /device name must start/);
  assert.throws(() => buildHoneygainCommand({ email: 'u@example.com', password: 'secret', deviceName: 'r1', command: ['-pass', 'other'] }), /Do not override/);
});

test('Honeygain device name validation accepts safe unique-style names and rejects invalid characters', () => {
  assert.equal(validateHoneygainDeviceName('honeyr1test2'), 'honeyr1test2');
  assert.equal(validateHoneygainDeviceName('honey-r1-test'), 'honey-r1-test');
  assert.throws(() => validateHoneygainDeviceName(''), /device name must start/);
  assert.throws(() => validateHoneygainDeviceName('honey r1'), /device name must start/);
  assert.throws(() => validateHoneygainDeviceName('../honey'), /device name must start/);
  assert.throws(() => validateHoneygainDeviceName('x'.repeat(65)), /device name must start/);
});

test('Honeygain diagnostics include exit/restart state and logs without exposing command credentials', () => {
  const output = formatHoneygainDiagnostics({
    Name: '/honey-r1',
    State: { Status: 'exited', Running: false, ExitCode: 1, Error: '', FinishedAt: '2026-12-07T00:00:00Z' },
    RestartCount: 3,
    HostConfig: { RestartPolicy: { Name: 'no' } },
    Config: { Cmd: ['-email', 'user@example.com', '-pass', 'do-not-show'] },
  }, 'Error processing authorisation (not_valid_uid)');
  assert.match(output, /Container: honey-r1/);
  assert.match(output, /Status: exited/);
  assert.match(output, /Exit code: 1/);
  assert.match(output, /Restart count: 3/);
  assert.match(output, /Restart policy: no/);
  assert.match(output, /not_valid_uid/);
  assert.doesNotMatch(output, /do-not-show/);
});

test('Honeygain containers default to no restart until auth is confirmed; other images keep unless-stopped', () => {
  assert.equal(resolveContainerRestartPolicy('honeygain/honeygain', undefined), 'no');
  assert.equal(resolveContainerRestartPolicy('nginx:latest', undefined), 'unless-stopped');
  assert.equal(resolveContainerRestartPolicy('honeygain/honeygain', 'unless-stopped'), 'unless-stopped');
  assert.equal(resolveContainerRestartPolicy('honeygain/honeygain', 'no'), 'no');
});
