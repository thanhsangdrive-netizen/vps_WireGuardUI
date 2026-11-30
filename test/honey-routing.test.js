'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseCidr, validateProfile } = require('../server/honey-routing');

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
