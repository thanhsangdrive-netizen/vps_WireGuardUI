'use strict';

// Docker host manager. Commands are executed with execFile (never through a shell).
// API intentionally avoids environment variables and secret-bearing inspect fields.
const { execFile, spawn } = require('node:child_process');
const { HttpError } = require('./http');

function runDocker(args, timeout = 30000, maxBuffer = 16 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    execFile('docker', args, { timeout, maxBuffer, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        const message = String(stderr || err.message || 'Docker command failed').trim().slice(0, 4000);
        reject(new Error(message));
      } else resolve(String(stdout || '').trim());
    });
  });
}

// Capture stdout and stderr together in arrival order (needed for `docker logs` and `docker compose`).
function runDockerCombined(args, timeout = 30000, maxBuffer = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];
    const stderrChunks = [];
    let totalBytes = 0;
    let stderrBytes = 0;
    let settled = false;
    let timedOut = false;
    let truncated = false;

    const timer = timeout > 0 ? setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, timeout) : null;

    const onData = (isErr) => (buf) => {
      if (isErr && stderrBytes < 65536) {
        const rem = 65536 - stderrBytes;
        stderrChunks.push(buf.length > rem ? buf.subarray(0, rem) : buf);
        stderrBytes += Math.min(buf.length, rem);
      }
      if (totalBytes < maxBuffer) {
        const rem = maxBuffer - totalBytes;
        chunks.push(buf.length > rem ? buf.subarray(0, rem) : buf);
        totalBytes += Math.min(buf.length, rem);
        if (buf.length > rem) truncated = true;
      } else {
        truncated = true;
      }
    };

    child.stdout.on('data', onData(false));
    child.stderr.on('data', onData(true));
    child.on('error', (err) => {
      if (timer) clearTimeout(timer);
      if (settled) return;
      settled = true;
      reject(new Error(String(err.message || 'Docker command failed').trim().slice(0, 4000)));
    });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      if (settled) return;
      settled = true;
      if (timedOut) {
        reject(new Error('Docker command timed out'));
        return;
      }
      if (code !== 0) {
        const errText = Buffer.concat(stderrChunks).toString('utf8').trim()
          || Buffer.concat(chunks).toString('utf8').trim()
          || `Docker command exited with code ${code}`;
        reject(new Error(errText.slice(0, 4000)));
        return;
      }
      let out = Buffer.concat(chunks).toString('utf8').trim();
      if (truncated) out += '\n… (output truncated)';
      resolve(out);
    });
  });
}

function parseJsonLines(raw) {
  return String(raw || '').split(/\r?\n/).filter(Boolean).map((line) => {
    try { return JSON.parse(line); } catch { return null; }
  }).filter(Boolean);
}

function parseSize(value) {
  const m = String(value || '').trim().match(/^([\d.]+)\s*(B|kB|KB|MB|GB|TB|KiB|MiB|GiB|TiB)?$/i);
  if (!m) return 0;
  const n = Number(m[1]);
  const unit = (m[2] || 'B').toLowerCase();
  const factor = unit === 'kb' || unit === 'kb' ? 1000 : unit === 'mb' ? 1000000 : unit === 'gb' ? 1000000000 : unit === 'tb' ? 1e12
    : unit === 'kib' ? 1024 : unit === 'mib' ? 1048576 : unit === 'gib' ? 1073741824 : unit === 'tib' ? 1099511627776 : 1;
  return Number.isFinite(n) ? Math.round(n * factor) : 0;
}

function validId(value) {
  return /^(?:sha256:)?[a-f0-9]{12,64}$/i.test(String(value || ''));
}
function safeName(value) {
  return /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(String(value || ''));
}

function registerDockerRoutes(router, { config, log = console, execDocker = runDocker, execDockerCombined = runDockerCombined }) {
  const ensureAvailable = async () => {
    if (config.mock) throw new HttpError(409, 'Docker management is disabled in demo/mock mode');
    try { return await execDocker(['version', '--format', '{{.Server.Version}}'], 15000); }
    catch (err) { throw new HttpError(503, 'Docker daemon is unavailable: ' + err.message); }
  };
  const list = async (args, label) => {
    try { return parseJsonLines(await execDocker(args)); }
    catch (err) { throw new HttpError(503, 'Could not list Docker ' + label + ': ' + err.message); }
  };
  const inspect = async (kind, id) => {
    if (!validId(id) && !safeName(id)) throw new HttpError(400, 'Invalid Docker resource identifier');
    try {
      const raw = await execDocker([kind, 'inspect', String(id)], 20000);
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr) || !arr[0]) throw new Error('Empty inspect result');
      return arr[0];
    } catch (err) { throw new HttpError(404, 'Docker resource not found: ' + err.message); }
  };

  router.get('/api/docker/containers', async () => {
    const version = await ensureAvailable();
    const [raw, statsRaw] = await Promise.all([
      execDocker(['ps', '-a', '--no-trunc', '--format', '{{json .}}']),
      execDocker(['stats', '--no-stream', '--format', '{{json .}}']).catch(() => ''),
    ]);
    const stats = new Map(parseJsonLines(statsRaw).map((s) => [String(s.ID || '').slice(0, 12), s]));
    const containers = parseJsonLines(raw).slice(0, 500).map((c) => {
      const st = stats.get(String(c.ID || '').slice(0, 12)) || {};
      return {
        id: String(c.ID || ''), name: String(c.Names || '').replace(/^\//, ''),
        image: String(c.Image || ''), command: String(c.Command || ''),
        created: String(c.CreatedAt || ''), status: String(c.Status || ''),
        state: String(c.State || '').toLowerCase(), ports: String(c.Ports || ''),
        cpu: String(st.CPUPerc || ''), memory: String(st.MemUsage || ''),
        memoryPercent: String(st.MemPerc || ''), netIO: String(st.NetIO || ''),
        blockIO: String(st.BlockIO || ''),
      };
    }).filter((c) => validId(c.id));
    return { version, containers, truncated: containers.length >= 500 };
  });

  router.get('/api/docker/overview', async () => {
    const version = await ensureAvailable();
    let info = {};
    try { info = JSON.parse(await execDocker(['info', '--format', '{{json .}}'], 20000)); } catch { /* older engine */ }
    const [containers, images, networks, volumes] = await Promise.all([
      list(['ps', '-a', '--no-trunc', '--format', '{{json .}}'], 'containers'),
      list(['image', 'ls', '--no-trunc', '--format', '{{json .}}'], 'images'),
      list(['network', 'ls', '--no-trunc', '--format', '{{json .}}'], 'networks'),
      list(['volume', 'ls', '--format', '{{json .}}'], 'volumes'),
    ]);
    const running = containers.filter((c) => String(c.State).toLowerCase() === 'running').length;
    return {
      version,
      host: {
        name: String(info.Name || ''), os: String(info.OperatingSystem || ''),
        architecture: String(info.Architecture || ''), kernel: String(info.KernelVersion || ''),
        storageDriver: String(info.Driver || ''), memoryBytes: Number(info.MemTotal || 0),
        cpus: Number(info.NCPU || 0), dockerRoot: String(info.DockerRootDir || ''),
        containers: Number(info.Containers || containers.length),
        images: Number(info.Images || images.length),
      },
      summary: {
        containers: containers.length, running,
        stopped: containers.length - running,
        images: images.length, networks: networks.length, volumes: volumes.length,
      },
    };
  });

  router.get('/api/docker/compose', async () => {
    const version = await ensureAvailable();
    let raw;
    try { raw = await execDocker(['compose', 'ls', '--all', '--format', 'json'], 30000); }
    catch (err) {
      return { version, available: false, projects: [], error: 'Docker Compose is unavailable: ' + err.message };
    }
    let rows = [];
    try {
      const parsed = JSON.parse(raw || '[]');
      rows = Array.isArray(parsed) ? parsed : (parsed && typeof parsed === 'object' ? [parsed] : []);
    } catch { rows = parseJsonLines(raw); }
    const projects = rows.slice(0, 300).map((p) => ({
      name: String(p.Name || p.name || ''),
      status: String(p.Status || p.status || ''),
      configFiles: String(p.ConfigFiles || p.configFiles || ''),
    })).filter((p) => safeName(p.name));
    return { version, available: true, projects };
  });

  router.post('/api/docker/compose/:name/action', async (ctx) => {
    await ensureAvailable();
    const name = String(ctx.params.name || '');
    if (!safeName(name)) throw new HttpError(400, 'Invalid Compose project name');
    const action = String(ctx.body.action || '');
    if (!['up', 'stop', 'restart', 'down'].includes(action)) throw new HttpError(400, 'Unsupported Compose action');
    let raw;
    try { raw = await execDocker(['compose', 'ls', '--all', '--format', 'json'], 30000); }
    catch (err) { throw new HttpError(503, 'Docker Compose is unavailable: ' + err.message); }
    let projects;
    try { projects = JSON.parse(raw || '[]'); } catch { projects = parseJsonLines(raw); }
    if (!Array.isArray(projects)) projects = projects && typeof projects === 'object' ? [projects] : [];
    const project = projects.find((p) => String(p.Name || p.name || '') === name);
    if (!project) throw new HttpError(404, 'Compose project not found');
    const configFiles = String(project.ConfigFiles || project.configFiles || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (!configFiles.length || configFiles.length > 20 || configFiles.some((p) => !p.startsWith('/'))) {
      throw new HttpError(409, 'Compose project does not expose valid absolute config file paths');
    }
    const args = ['compose', '--project-name', name];
    for (const file of configFiles) args.push('--file', file);
    if (action === 'up') args.push('up', '-d');
    else if (action === 'down') args.push('down'); // deliberately omit --volumes
    else args.push(action);
    try {
      const output = await execDockerCombined(args, 10 * 60 * 1000, 16 * 1024 * 1024);
      log.warn('Docker Compose project ' + action + ': ' + name);
      return { ok: true, action, name, output: output.slice(-12000) };
    } catch (err) { throw new HttpError(409, 'Compose action failed: ' + err.message); }
  });

  router.get('/api/docker/images', async () => {
    const version = await ensureAvailable();
    const rows = await list(['image', 'ls', '--no-trunc', '--format', '{{json .}}'], 'images');
    const images = rows.slice(0, 1000).map((i) => ({
      id: String(i.ID || '').replace(/^sha256:/i, ''), repository: String(i.Repository || ''),
      tag: String(i.Tag || ''), size: String(i.Size || ''),
      sizeBytes: parseSize(i.Size), created: String(i.CreatedAt || ''),
      containers: String(i.Containers || ''),
    })).filter((i) => validId(i.id));
    return { version, images, truncated: images.length >= 1000 };
  });

  router.get('/api/docker/networks', async () => {
    const version = await ensureAvailable();
    const rows = await list(['network', 'ls', '--no-trunc', '--format', '{{json .}}'], 'networks');
    const networks = rows.slice(0, 500).map((n) => ({
      id: String(n.ID || ''), name: String(n.Name || ''),
      driver: String(n.Driver || ''), scope: String(n.Scope || ''),
      created: String(n.CreatedAt || ''), labels: String(n.Labels || ''),
    })).filter((n) => validId(n.id));
    return { version, networks };
  });

  router.get('/api/docker/volumes', async () => {
    const version = await ensureAvailable();
    const rows = await list(['volume', 'ls', '--format', '{{json .}}'], 'volumes');
    const volumes = rows.slice(0, 1000).map((v) => ({
      name: String(v.Name || ''), driver: String(v.Driver || ''),
      mountpoint: String(v.Mountpoint || ''), scope: String(v.Scope || ''),
      labels: String(v.Labels || ''),
    })).filter((v) => safeName(v.name));
    return { version, volumes };
  });

  router.get('/api/docker/containers/:id/inspect', async (ctx) => {
    await ensureAvailable();
    const c = await inspect('container', ctx.params.id);
    const state = c.State || {};
    const host = c.HostConfig || {};
    const networkSettings = c.NetworkSettings || {};
    const mounts = (c.Mounts || []).map((m) => ({
      type: m.Type, name: m.Name || '', source: m.Source || '',
      destination: m.Destination || '', mode: m.Mode || '',
      rw: !!m.RW, propagation: m.Propagation || '',
    }));
    return {
      id: c.Id, name: String(c.Name || '').replace(/^\//, ''),
      image: c.Config?.Image || '', imageId: c.Image || '',
      created: c.Created, state: {
        status: state.Status, running: !!state.Running, paused: !!state.Paused,
        restarting: !!state.Restarting, exitCode: state.ExitCode,
        startedAt: state.StartedAt, finishedAt: state.FinishedAt, error: state.Error,
      },
      restartPolicy: host.RestartPolicy?.Name || 'no',
      networkMode: host.NetworkMode || '',
      ports: networkSettings.Ports || {},
      networks: Object.entries(networkSettings.Networks || {}).map(([name, n]) => ({
        name, ip: n.IPAddress || '', gateway: n.Gateway || '',
        mac: n.MacAddress || '', aliases: n.Aliases || [],
      })),
      mounts, labels: c.Config?.Labels || {},
      command: c.Config?.Cmd || [], entrypoint: c.Config?.Entrypoint || [],
      workingDir: c.Config?.WorkingDir || '', user: c.Config?.User || '',
      // Never return Config.Env: it commonly contains credentials.
    };
  });

  router.get('/api/docker/containers/:id/logs', async (ctx) => {
    await ensureAvailable();
    const id = String(ctx.params.id || '');
    if (!validId(id) && !safeName(id)) throw new HttpError(400, 'Invalid Docker container identifier');
    const tail = Math.min(2000, Math.max(1, Number(ctx.query.tail) || 300));
    const since = Math.max(0, Number(ctx.query.since) || 0);
    try {
      const logs = await execDockerCombined(['logs', '--timestamps', '--tail', String(tail), ...(since ? ['--since', String(since)] : []), id], 30000, 8 * 1024 * 1024);
      return { logs, tail };
    } catch (err) { throw new HttpError(409, 'Could not read container logs: ' + err.message); }
  });

  router.post('/api/docker/containers/create', async (ctx) => {
    await ensureAvailable();
    const body = ctx.body || {};
    const name = String(body.name || '').trim();
    const image = String(body.image || '').trim();
    const restart = String(body.restart || 'unless-stopped');
    const hostPort = String(body.hostPort || '').trim();
    const containerPort = String(body.containerPort || '').trim();
    if (!safeName(name)) throw new HttpError(400, 'Container name must use letters, numbers, dot, underscore or hyphen');
    if (!image || image.length > 256 || !/^[a-zA-Z0-9][a-zA-Z0-9._:/@-]*$/.test(image) || image.includes('..')) {
      throw new HttpError(400, 'Enter a valid Docker image reference');
    }
    if (!['no', 'always', 'unless-stopped', 'on-failure'].includes(restart)) throw new HttpError(400, 'Invalid restart policy');
    if (!!hostPort !== !!containerPort) throw new HttpError(400, 'Enter both host and container ports');
    const args = ['run', '-d', '--name', name, '--restart', restart];
    if (hostPort && containerPort) {
      if (!/^\d{1,5}$/.test(hostPort) || !/^\d{1,5}(?:\/(?:tcp|udp))?$/.test(containerPort)
        || Number(hostPort) < 1 || Number(hostPort) > 65535 || Number(containerPort.split('/')[0]) < 1 || Number(containerPort.split('/')[0]) > 65535) {
        throw new HttpError(400, 'Ports must be between 1 and 65535');
      }
      args.push('-p', hostPort + ':' + containerPort);
    }
    args.push(image);
    try {
      const id = await execDocker(args, 5 * 60 * 1000);
      log.info('Docker container created: ' + id.slice(0, 12) + ' (' + name + ')');
      return { ok: true, id, name, image };
    } catch (err) { throw new HttpError(409, 'Could not create container: ' + err.message); }
  });

  router.post('/api/docker/containers/:id/action', async (ctx) => {
    await ensureAvailable();
    const id = String(ctx.params.id || '');
    if (!validId(id) && !safeName(id)) throw new HttpError(400, 'Invalid Docker container identifier');
    const action = String(ctx.body.action || '');
    if (!['start', 'stop', 'restart', 'remove'].includes(action)) throw new HttpError(400, 'Unsupported Docker action');
    const c = await inspect('container', id);
    const fullId = String(c.Id || '');
    if (!/^[a-f0-9]{64}$/i.test(fullId)) throw new HttpError(409, 'Docker returned an invalid container ID');
    try {
      if (action === 'remove') await execDocker(['rm', '-f', fullId], 120000);
      else await execDocker([action, fullId], action === 'stop' || action === 'restart' ? 120000 : 30000);
    } catch (err) { throw new HttpError(409, 'Docker action failed: ' + err.message); }
    log.info('Docker container ' + action + ': ' + fullId.slice(0, 12));
    return { ok: true, action, id: fullId };
  });

  router.post('/api/docker/images/pull', async (ctx) => {
    await ensureAvailable();
    const reference = String(ctx.body.image || '').trim();
    if (!reference || reference.length > 256 || !/^[a-zA-Z0-9][a-zA-Z0-9._:/@-]*$/.test(reference) || reference.includes('..')) {
      throw new HttpError(400, 'Enter a valid image reference, for example nginx:alpine');
    }
    try {
      const output = await execDockerCombined(['pull', reference], 10 * 60 * 1000, 16 * 1024 * 1024);
      log.info('Docker image pulled: ' + reference);
      return { ok: true, image: reference, output: output.slice(-12000) };
    } catch (err) { throw new HttpError(409, 'Image pull failed: ' + err.message); }
  });

  router.post('/api/docker/images/:id/action', async (ctx) => {
    await ensureAvailable();
    const id = String(ctx.params.id || '');
    if (!validId(id)) throw new HttpError(400, 'Invalid Docker image ID');
    const action = String(ctx.body.action || '');
    if (action !== 'remove') throw new HttpError(400, 'Unsupported Docker image action');
    const image = await inspect('image', id);
    try { await execDocker(['image', 'rm', String(image.Id)], 120000); }
    catch (err) { throw new HttpError(409, 'Image cannot be removed: ' + err.message); }
    log.info('Docker image removed: ' + String(image.Id).slice(0, 12));
    return { ok: true, action, id: image.Id };
  });

  router.post('/api/docker/networks/:id/action', async (ctx) => {
    await ensureAvailable();
    const id = String(ctx.params.id || '');
    if (!validId(id) && !safeName(id)) throw new HttpError(400, 'Invalid Docker network identifier');
    const action = String(ctx.body.action || '');
    if (action !== 'remove') throw new HttpError(400, 'Unsupported Docker network action');
    const network = await inspect('network', id);
    try { await execDocker(['network', 'rm', String(network.Id)], 30000); }
    catch (err) { throw new HttpError(409, 'Network cannot be removed (it may be in use): ' + err.message); }
    log.info('Docker network removed: ' + String(network.Id).slice(0, 12));
    return { ok: true, action, id: network.Id };
  });

  router.post('/api/docker/volumes/:name/action', async (ctx) => {
    await ensureAvailable();
    const name = String(ctx.params.name || '');
    if (!safeName(name)) throw new HttpError(400, 'Invalid Docker volume name');
    const action = String(ctx.body.action || '');
    if (action !== 'remove') throw new HttpError(400, 'Unsupported Docker volume action');
    await inspect('volume', name);
    try { await execDocker(['volume', 'rm', name], 30000); }
    catch (err) { throw new HttpError(409, 'Volume cannot be removed (it may be in use): ' + err.message); }
    log.warn('Docker volume removed: ' + name);
    return { ok: true, action, name };
  });
}

module.exports = { registerDockerRoutes, runDockerCombined, parseJsonLines, parseSize, validId, safeName };
