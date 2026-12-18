'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { registerDockerRoutes, validId } = require('../server/docker-manager');

function createMockRouter() {
  const routes = {};
  return {
    routes,
    get(path, fn) { routes[`GET ${path}`] = fn; },
    post(path, fn) { routes[`POST ${path}`] = fn; },
  };
}

test('validId accepts raw hex IDs and sha256-prefixed Docker image IDs', () => {
  const hex = 'a'.repeat(64);
  assert.equal(validId(hex), true);
  assert.equal(validId('sha256:' + hex), true);
  assert.equal(validId('SHA256:' + '0123456789ab'), true);
  assert.equal(validId('not-an-id'), false);
  assert.equal(validId('sha256:short'), false);
});

test('GET /api/docker/images preserves images whose docker image ls --no-trunc ID has sha256 prefix', async () => {
  const router = createMockRouter();
  const sha = '0123456789abcdef'.repeat(4);
  registerDockerRoutes(router, {
    config: { mock: false },
    execDocker: async (args) => {
      if (args[0] === 'version') return '27.3.1';
      if (args[0] === 'image' && args[1] === 'ls') {
        return JSON.stringify({
          ID: 'sha256:' + sha,
          Repository: 'honeygain/honeygain',
          Tag: 'latest',
          Size: '112MB',
          CreatedAt: '2026-12-18 10:00:00 +0000 UTC',
          Containers: 'N/A',
        });
      }
      throw new Error('Unexpected args: ' + args.join(' '));
    },
  });

  const res = await router.routes['GET /api/docker/images']({});
  assert.equal(res.images.length, 1);
  assert.equal(res.images[0].id, sha);
  assert.equal(res.images[0].repository, 'honeygain/honeygain');
  assert.equal(res.images[0].tag, 'latest');
});

test('GET /api/docker/containers/:id/logs uses combined stdout/stderr runner', async () => {
  const router = createMockRouter();
  const calls = [];
  registerDockerRoutes(router, {
    config: { mock: false },
    execDocker: async (args) => {
      if (args[0] === 'version') return '27.3.1';
      throw new Error('Unexpected args');
    },
    execDockerCombined: async (args) => {
      calls.push(args);
      return '2026-12-18T17:00:00Z [stderr] honeygain connected';
    },
  });

  const res = await router.routes['GET /api/docker/containers/:id/logs']({
    params: { id: 'honey-r1' },
    query: { tail: '500' },
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], ['logs', '--timestamps', '--tail', '500', 'honey-r1']);
  assert.match(res.logs, /honeygain connected/);
});

test('GET /api/docker/compose handles null JSON output safely', async () => {
  const router = createMockRouter();
  registerDockerRoutes(router, {
    config: { mock: false },
    execDocker: async (args) => {
      if (args[0] === 'version') return '27.3.1';
      if (args[0] === 'compose' && args[1] === 'ls') return 'null';
      throw new Error('Unexpected args');
    },
  });

  const res = await router.routes['GET /api/docker/compose']({});
  assert.equal(res.available, true);
  assert.deepEqual(res.projects, []);
});
