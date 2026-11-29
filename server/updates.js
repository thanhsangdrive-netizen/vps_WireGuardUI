'use strict';

// Keeping WireGuard up to date.
// WireGuard has two parts:
//  - the kernel module (built into Linux 5.6+, updated with the kernel → needs a reboot)
//  - wireguard-tools (`wg`, `wg-quick`), a normal package → can be upgraded live;
//    running tunnels are not interrupted because the kernel does the work.

const fs = require('node:fs');
const os = require('node:os');
const { execFile } = require('node:child_process');

const PACKAGE = 'wireguard-tools';
const MOCK_NEW = '1.0.20210914-1ubuntu2.1';

function run(cmd, args, { timeout = 120_000, env = {} } = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C', ...env } },
      (err, stdout, stderr) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout), stderr: String(stderr), error: err }));
  });
}

const exists = (p) => { try { fs.accessSync(p); return true; } catch { return false; } };
const which = (bin) => ['/usr/bin', '/usr/sbin', '/bin', '/sbin', '/usr/local/bin'].some((d) => exists(`${d}/${bin}`));

function detectPackageManager() {
  if (which('apt-get')) return 'apt';
  if (which('dnf')) return 'dnf';
  if (which('yum')) return 'yum';
  if (which('zypper')) return 'zypper';
  if (which('pacman')) return 'pacman';
  if (which('apk')) return 'apk';
  return null;
}

/** "wireguard-tools v1.0.20210914 - https://…" → "1.0.20210914" */
function parseToolsVersion(text) {
  const m = /v?(\d+\.\d+\.\d+)/.exec(String(text || ''));
  return m ? m[1] : null;
}

/** `apt-cache policy` → { installed, candidate } */
function parseAptPolicy(text) {
  const inst = /Installed:\s*(\S+)/.exec(text);
  const cand = /Candidate:\s*(\S+)/.exec(text);
  const clean = (v) => (v && v[1] !== '(none)' ? v[1] : null);
  return { installed: clean(inst), candidate: clean(cand) };
}

/** `dnf check-update <pkg>` lists "wireguard-tools.x86_64   1.0.20210914-3.el9   appstream" when an update exists */
function parseDnfCheck(text, pkg = PACKAGE) {
  for (const line of String(text).split('\n')) {
    const f = line.trim().split(/\s+/);
    if (f.length >= 2 && f[0].split('.')[0] === pkg) return f[1];
  }
  return null;
}

/** `apk version -l '<' <pkg>`: "wireguard-tools-1.0.20210914-r3  < 1.0.20210914-r4" */
function parseApkVersion(text, pkg = PACKAGE) {
  for (const line of String(text).split('\n')) {
    if (!line.startsWith(`${pkg}-`)) continue;
    const m = /<\s*(\S+)/.exec(line);
    if (m) return m[1];
  }
  return null;
}

/** `zypper list-updates` table row: "v | repo | wireguard-tools | 1.0.1-1 | 1.0.2-1 | x86_64" */
function parseZypperUpdates(text, pkg = PACKAGE) {
  for (const line of String(text).split('\n')) {
    const f = line.split('|').map((x) => x.trim());
    if (f.length >= 5 && f[2] === pkg) return f[4];
  }
  return null;
}

/** Inside Docker/Podman a package upgrade is lost when the container is recreated. */
const inContainer = () => exists('/.dockerenv') || exists('/run/.containerenv') || !!process.env.container;

function createUpdater({ config, log, onEvent = () => {} }) {
  const pm = config.mock ? 'apt' : detectPackageManager();
  const container = !config.mock && inContainer();
  let lastCheck = null; // { at, installed, available, error, refreshed }
  let job = null; // { action, running, startedAt, finishedAt, ok, log: [] }
  let checking = null; // one check at a time (package managers hold a lock)
  const mock = { installed: '1.0.20210914-1ubuntu2' }; // demo: pretend a newer package exists until "installed"
  let timer = null;

  async function installedVersion() {
    if (config.mock) return mock.installed;
    if (pm === 'apk') {
      const r = await run('apk', ['info', '-v', PACKAGE]);
      const line = r.stdout.split('\n').find((l) => l.startsWith(`${PACKAGE}-`) && /^\d/.test(l.slice(PACKAGE.length + 1)));
      if (line) return line.slice(PACKAGE.length + 1).trim();
    } else if (pm === 'apt') {
      const r = await run('dpkg-query', ['-W', '-f=${Version}', PACKAGE]);
      if (r.code === 0 && r.stdout.trim()) return r.stdout.trim();
    } else if (pm === 'dnf' || pm === 'yum' || pm === 'zypper') {
      const r = await run('rpm', ['-q', '--qf', '%{VERSION}-%{RELEASE}', PACKAGE]);
      if (r.code === 0) return r.stdout.trim();
    } else if (pm === 'pacman') {
      const r = await run('pacman', ['-Q', PACKAGE]);
      if (r.code === 0) return r.stdout.trim().split(/\s+/)[1] || null;
    }
    const w = await run('wg', ['--version']);
    return parseToolsVersion(w.stdout);
  }

  function rebootRequired() {
    if (config.mock) return { required: false, packages: [] };
    if (exists('/var/run/reboot-required')) {
      let pkgs = [];
      try { pkgs = fs.readFileSync('/var/run/reboot-required.pkgs', 'utf8').split('\n').filter(Boolean); } catch { /* none */ }
      return { required: true, packages: [...new Set(pkgs)].slice(0, 20) };
    }
    return { required: false, packages: [] };
  }

  async function versions() {
    let tools = null;
    if (config.mock) tools = '1.0.20210914';
    else tools = parseToolsVersion((await run('wg', ['--version'])).stdout);
    let module = 'built into the kernel';
    try {
      const v = fs.readFileSync('/sys/module/wireguard/version', 'utf8').trim();
      if (v) module = `module ${v}`;
    } catch { /* built in, or not loaded */ }
    if (!config.mock && !exists('/sys/module/wireguard')) module = 'not loaded';
    return {
      tools,
      package: await installedVersion(),
      kernel: config.mock ? '6.8.0-49-generic' : os.release(),
      module,
      app: config.version,
      appCommit: config.build?.commit || null,
      node: process.version,
      packageManager: pm,
      reboot: rebootRequired(),
    };
  }

  /**
   * Is a newer wireguard-tools package available?
   * `refresh` re-downloads the package lists first (slower; used by the "Check now" button).
   */
  function check(opts) {
    if (!checking) checking = doCheck(opts).finally(() => { checking = null; });
    return checking;
  }

  async function doCheck({ refresh = false } = {}) {
    const at = Date.now();
    try {
      const installed = await installedVersion();
      let available = null;
      if (config.mock) {
        await new Promise((r) => setTimeout(r, 600));
        available = mock.installed === MOCK_NEW ? null : MOCK_NEW;
      } else if (pm === 'apt') {
        if (refresh) {
          const u = await run('apt-get', ['-o', 'DPkg::Lock::Timeout=120', '-qq', 'update'], { timeout: 300_000, env: { DEBIAN_FRONTEND: 'noninteractive' } });
          if (u.code !== 0) log.warn(`apt-get update: ${u.stderr.trim().split('\n').pop()}`);
        }
        const p = parseAptPolicy((await run('apt-cache', ['policy', PACKAGE])).stdout);
        if (p.candidate && p.installed && p.candidate !== p.installed) {
          const cmp = await run('dpkg', ['--compare-versions', p.candidate, 'gt', p.installed]);
          if (cmp.code === 0) available = p.candidate;
        }
      } else if (pm === 'dnf' || pm === 'yum') {
        const r = await run(pm, ['-q', ...(refresh ? ['--refresh'] : ['-C']), 'check-update', PACKAGE], { timeout: 300_000 });
        if (r.code === 100) available = parseDnfCheck(r.stdout);
      } else if (pm === 'zypper') {
        if (refresh) await run('zypper', ['-n', '-q', 'refresh'], { timeout: 300_000 });
        available = parseZypperUpdates((await run('zypper', ['-n', 'list-updates'])).stdout);
      } else if (pm === 'apk') {
        if (refresh) await run('apk', ['update', '-q'], { timeout: 300_000 });
        // "wireguard-tools-1.0.20210914-r3 < 1.0.20210914-r4"
        const r = await run('apk', ['version', '-l', '<', PACKAGE]);
        available = parseApkVersion(r.stdout);
      } else if (pm === 'pacman') {
        // Checking safely needs `checkupdates` (pacman-contrib); never do a partial -Sy here
        if (which('checkupdates')) {
          const r = await run('checkupdates', []);
          const line = r.stdout.split('\n').find((l) => l.startsWith(`${PACKAGE} `));
          if (line) available = line.split('->')[1]?.trim() || null;
        }
      }
      lastCheck = { at, installed, available, error: null, refreshed: refresh };
    } catch (err) {
      lastCheck = { at, installed: null, available: null, error: err.message, refreshed: refresh };
    }
    return lastCheck;
  }

  const supportsUpgrade = () => !container && ['apt', 'dnf', 'yum', 'zypper'].includes(pm);

  /** Upgrade wireguard-tools in the background; progress goes to job.log. */
  function upgrade(actor) {
    if (job && job.running) return job;
    if (!supportsUpgrade()) {
      throw Object.assign(new Error(container
        ? 'This runs in a container: pull the new image and recreate the container (docker compose pull && docker compose up -d).'
        : pm === 'pacman'
        ? 'On Arch, update the whole system with "pacman -Syu" (partial upgrades are not supported).'
        : 'Automatic updates are not supported on this system. Update the wireguard-tools package with your package manager.'), { status: 409 });
    }
    job = { action: 'upgrade', running: true, startedAt: Date.now(), finishedAt: null, ok: null, log: [], actor };
    const say = (line) => {
      for (const l of String(line).split('\n')) if (l.trim()) job.log.push(l.replace(/\r/g, ''));
      if (job.log.length > 400) job.log.splice(0, job.log.length - 400);
    };
    (async () => {
      const before = await installedVersion();
      say(`Current ${PACKAGE}: ${before || 'unknown'}`);
      let steps;
      if (config.mock) {
        steps = [];
        for (const l of ['Reading package lists...', 'Building dependency tree...', `The following packages will be upgraded:\n  ${PACKAGE}`,
          `Unpacking ${PACKAGE} (1.0.20210914-1ubuntu2.1) over (1.0.20210914-1ubuntu2) ...`, `Setting up ${PACKAGE} (1.0.20210914-1ubuntu2.1) ...`]) {
          await new Promise((r) => setTimeout(r, 450));
          say(l);
        }
      } else if (pm === 'apt') {
        steps = [
          ['apt-get', ['-o', 'DPkg::Lock::Timeout=300', '-q', 'update']],
          ['apt-get', ['-o', 'DPkg::Lock::Timeout=300', '-y', '-q', 'install', '--only-upgrade', PACKAGE]],
        ];
      } else if (pm === 'dnf' || pm === 'yum') {
        steps = [[pm, ['-y', '-q', 'upgrade', PACKAGE]]];
      } else {
        steps = [['zypper', ['-n', 'update', PACKAGE]]];
      }
      let ok = true;
      for (const [cmd, args] of steps) {
        say(`$ ${cmd} ${args.join(' ')}`);
        const r = await run(cmd, args, { timeout: 900_000, env: { DEBIAN_FRONTEND: 'noninteractive' } });
        say(r.stdout);
        if (r.code !== 0) {
          say(r.stderr);
          say(`Command failed with exit code ${r.code}`);
          ok = false;
          break;
        }
      }
      if (config.mock && ok) mock.installed = MOCK_NEW;
      const after = await installedVersion();
      say(ok ? `Done. ${PACKAGE} is now ${after || 'unknown'}. Running tunnels were not interrupted.` : 'The update did not complete.');
      job.ok = ok;
      await check();
      log.info(`${PACKAGE} upgrade ${ok ? 'finished' : 'failed'} (${before} → ${after})`);
      onEvent('server.update', ok
        ? (before === after ? `${PACKAGE} is already the newest version (${after})` : `${PACKAGE} updated from ${before} to ${after}`)
        : `${PACKAGE} update failed`, actor);
    })().catch((err) => {
      say(`Error: ${err.message}`);
      job.ok = false;
      onEvent('server.update', `${PACKAGE} update failed: ${err.message}`, actor);
    }).finally(() => {
      job.running = false;
      job.finishedAt = Date.now();
    });
    return job;
  }

  return {
    versions,
    check,
    upgrade,
    supportsUpgrade,
    rebootRequired,
    state: () => ({ lastCheck, job, checking: !!checking, supportsUpgrade: supportsUpgrade(), packageManager: pm, container }),
    updateAvailable: () => !!(lastCheck && lastCheck.available),
    /** Look for updates shortly after start and then once a day (from the local package lists). */
    start() {
      if (!pm) return;
      const tick = () => check({ refresh: false }).catch(() => {});
      setTimeout(tick, config.mock ? 3000 : 120_000).unref?.();
      timer = setInterval(tick, 24 * 3600_000);
      timer.unref?.();
    },
    stop() { clearInterval(timer); },
  };
}

module.exports = { createUpdater, inContainer, parseToolsVersion, parseAptPolicy, parseDnfCheck, parseZypperUpdates, parseApkVersion };
