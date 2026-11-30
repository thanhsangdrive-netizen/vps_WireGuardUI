'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseAddress, replacePeerBlock, updatePeerAllowedIps } = require('../server/honey-peers');

test('Honey interface address parser accepts a usable IPv4 tunnel CIDR', () => {
  const parsed = parseAddress('[Interface]\nAddress = 10.78.177.1/24, fd00::1/64\nListenPort = 51827\n');
  assert.equal(parsed.ip, '10.78.177.1');
  assert.equal(parsed.prefix, 24);
  assert.equal(parsed.network, 0x0a4eb100);
  assert.equal(parsed.broadcast, 0x0a4eb1ff);
});

test('Honey address parser rejects missing and too-small subnets', () => {
  assert.throws(() => parseAddress('[Interface]\nListenPort = 51820\n'), e => e.message.includes('IPv4 Address CIDR'));
  assert.throws(() => parseAddress('[Interface]\nAddress = 10.78.177.1/31\n'), e => e.message.includes('between /16 and /30'));
});

test('peer block update targets the matching public key and preserves other peers', () => {
  const conf = '[Interface]\nPrivateKey = server\nAddress = 10.78.177.1/24\n\n[Peer]\nPublicKey = first-key\nAllowedIPs = 10.78.177.2/32\n\n[Peer]\nPublicKey = second-key\nAllowedIPs = 10.78.177.3/32\n';
  const updated = replacePeerBlock(conf, 'second-key', lines => lines.map(line => line.startsWith('AllowedIPs =') ? 'AllowedIPs = 10.78.177.3/32, 192.168.177.0/24' : line));
  assert.ok(updated.includes('PublicKey = first-key\nAllowedIPs = 10.78.177.2/32'));
  assert.ok(updated.includes('PublicKey = second-key\nAllowedIPs = 10.78.177.3/32, 192.168.177.0/24'));
});

test('Honey peer AllowedIPs edits update the persistent config even with indentation', () => {
  const conf = '[Interface]\\nAddress = 10.78.177.1/24\\n\\n[Peer]\\nPublicKey = router-key\\n  AllowedIPs = 10.78.177.2/32\\n';
  const updated = updatePeerAllowedIps(conf, 'router-key', '10.78.177.2/32, 192.168.177.0/24');
  assert.ok(updated.includes('AllowedIPs = 10.78.177.2/32, 192.168.177.0/24'));
  assert.ok(!updated.includes('  AllowedIPs = 10.78.177.2/32\\n'));
});

test('peer block removal leaves other peers untouched', () => {
  const conf = '[Interface]\nAddress = 10.78.177.1/24\n\n[Peer]\nPublicKey = first-key\nAllowedIPs = 10.78.177.2/32\n\n[Peer]\nPublicKey = second-key\nAllowedIPs = 10.78.177.3/32\n';
  const updated = replacePeerBlock(conf, 'first-key', () => []);
  assert.ok(!updated.includes('first-key'));
  assert.ok(updated.includes('PublicKey = second-key'));
});
