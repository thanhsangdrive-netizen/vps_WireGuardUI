'use strict';

const { execFile } = require('node:child_process');
const { HttpError } = require('./http');

function runDocker(args, timeout = 30000) {
  return new Promise((resolve, reject) => {
    execFile('docker', args, { timeout, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr || err.message).trim()));
      else resolve(String(stdout || '').trim());
    });
  });
}

function parseJsonLines(raw) {
  return String(raw || '').split(/\r?\n/).filter(Boolean).map((line) => {
    try { return JSON.parse(line); } catch { return null; }
  }).filter(Boolean);
}

function registerDockerRoutes(router, { config, log = console }) {
  const ensureAvailable = async () => {
    if (config.mock) throw new HttpError(409, 'Docker management is disabled in demo/mock mode');
    try { return await runDocker(['version', '--format', '{{.Server.Version}}'], 15000); }
    catch (err) { throw new HttpError(503, 'Docker daemon is unavailable: ' + err.message); }
  };

  router.get('/api/docker/containers', async () => {
    const version = await ensureAvailable();
    let raw;
    try {
      raw = await runDocker(['ps', '-a', '--no-trunc', '--format', '{{json .}}']);
    } catch (err) {
      throw new HttpError(503, 'Could not list Docker containers: ' + err.message);
    }
    const containers = parseJsonLines(raw).slice(0, 500).map((c) => ({
      id: String(c.ID || ''),
      name: String(c.Names || '').replace(/^\//, ''),
      image: String(c.Image || ''),
      command: String(c.Command || ''),
      created: String(c.CreatedAt || ''),
      status: String(c.Status || ''),
      state: String(c.State || '').toLowerCase(),
      ports: String(c.Ports || ''),
    })).filter((c) => /^[a-f0-9]{12,64}$/i.test(c.id));
    return { version, containers, truncated: containers.length >= 500 };
  });

  router.post('/api/docker/containers/:id/action', async (ctx) => {
    await ensureAvailable();
    const id = String(ctx.params.id || '');
    if (!/^[a-f0-9]{12,64}$/i.test(id)) throw new HttpError(400, 'Invalid Docker container ID');
    const action = String(ctx.body.action || '');
    if (!['start', 'stop', 'restart', 'remove'].includes(action)) throw new HttpError(400, 'Unsupported Docker action');
    let fullId;
    try {
      fullId = await runDocker(['inspect', '--format', '{{.Id}}', id], 15000);
    } catch (err) {
      throw new HttpError(404, 'Docker container not found: ' + err.message);
    }
    if (!/^[a-f0-9]{64}$/i.test(fullId)) throw new HttpError(409, 'Docker returned an invalid container ID');
    try {
      if (action === 'remove') await runDocker(['rm', '-f', fullId], 120000);
      else await runDocker([action, fullId], action === 'stop' || action === 'restart' ? 120000 : 30000);
    } catch (err) {
      throw new HttpError(409, 'Docker action failed: ' + err.message);
    }
    log.info('Docker container ' + action + ': ' + fullId.slice(0, 12));
    return { ok: true, action, id: fullId };
  });
}

module.exports = { registerDockerRoutes, parseJsonLines };
