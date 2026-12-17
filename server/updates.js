'use strict';

// Keeping WireGuard up to date.
// WireGuard has two parts:
//  - the kernel module (built into Linux 5.6+, updated with the kernel → needs a reboot)
//  - wireguard-tools (`wg`, `wg-quick`), a normal package → can be upgraded live;
//    running tunnels are not interrupted because the kernel does the work.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');

const PACKAGE = 'wireguard-tools';
const MOCK_NEW = '1.0.20210914-1ubuntu2.1';
const DEFAULT_UPDATE_REPO = 'thanhsangdrive-netizen/vps_WireGuardUI';
const DEFAULT_UPDATE_BRANCH = 'main';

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

function resolveAppUpdateSource(config = {}) {
  const rawRepo = String(config.updateRepo || DEFAULT_UPDATE_REPO).trim();
  const repo = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(rawRepo) ? rawRepo : DEFAULT_UPDATE_REPO;
  const rawBranch = String(config.updateBranch || DEFAULT_UPDATE_BRANCH).trim();
  const branch = /^[a-zA-Z0-9_./-]{1,128}$/.test(rawBranch) && !rawBranch.includes('..') ? rawBranch : DEFAULT_UPDATE_BRANCH;
  const rawTarball = String(config.updateTarball || '').trim();
  const tarball = /^https:\/\/\S+$/.test(rawTarball)
    ? rawTarball
    : `https://github.com/${repo}/archive/refs/heads/${branch}.tar.gz`;
  return { repo, branch, tarball };
}

function parseGithubCommit(data) {
  if (!data || typeof data !== 'object') return null;
  const sha = String(data.sha || '').trim().toLowerCase();
  if (!/^[0-9a-f]{7,40}$/.test(sha)) return null;
  const rawMsg = String(data.commit?.message || '').split(/\r?\n/)[0].trim();
  const rawDate = data.commit?.committer?.date || data.commit?.author?.date || null;
  const date = typeof rawDate === 'string' && !Number.isNaN(Date.parse(rawDate)) ? rawDate : null;
  return { commit: sha, shortCommit: sha.slice(0, 7), message: rawMsg.slice(0, 140), date };
}

function commitsMatch(localCommit, remoteCommit) {
  const a = String(localCommit || '').trim().toLowerCase();
  const b = String(remoteCommit || '').trim().toLowerCase();
  if (!/^[0-9a-f]{7,40}$/.test(a) || !/^[0-9a-f]{7,40}$/.test(b)) return false;
  return a.startsWith(b) || b.startsWith(a);
}

function resolveSelfUpdateScript() {
  const bundled = path.join(__dirname, 'scripts', 'wgui-self-update.sh');
  if (exists(bundled)) return bundled;
  const installed = '/usr/local/sbin/wgui-self-update';
  if (exists(installed)) return installed;
  return null;
}

function createUpdater({ config, log, onEvent = () => {} }) {
  const pm = config.mock ? 'apt' : detectPackageManager();
  const container = !config.mock && inContainer();
  const appSource = resolveAppUpdateSource(config);
  const dataDir = config.dataDir ? path.resolve(config.dataDir) : '';
  const appStateFile = dataDir ? path.join(dataDir, 'app-update-state.json') : null;
  const appLogFile = dataDir ? path.join(dataDir, 'app-update.log') : null;
  let lastCheck = null; // { at, installed, available, error, refreshed }
  let appCheck = null; // { at, current, latest, shortLatest, message, date, available, error }
  let job = null; // { action, running, startedAt, finishedAt, ok, log: [] }
  let appJob = null; // in-memory mock app update job
  let checking = null; // one check at a time (package managers hold a lock)
  const mock = { installed: '1.0.20210914-1ubuntu2' }; // demo: pretend a newer package exists until "installed"
  const mockInstalled = config.build?.commit || '3e68e96';
  const mockApp = {
    installedCommit: mockInstalled,
    latestCommit: config.mockAppLatest || (config.demo ? 'f0c4a129876543210abcdef1234567890abcdef1' : mockInstalled),
    latestMessage: 'Pull latest WireGuard UI source and run setup',
    latestDate: new Date().toISOString(),
  };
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
      appCommit: config.mock ? mockApp.installedCommit : (config.build?.commit || null),
      node: process.version,
      packageManager: pm,
      reboot: rebootRequired(),
    };
  }

  function readPersistedAppJob() {
    if (config.mock) return appJob;
    if (!appStateFile || !exists(appStateFile)) return appJob;
    try {
      const parsed = JSON.parse(fs.readFileSync(appStateFile, 'utf8'));
      if (!parsed || typeof parsed !== 'object') return appJob;
      let lines = [];
      if (appLogFile && exists(appLogFile)) {
        const raw = fs.readFileSync(appLogFile, 'utf8');
        lines = raw.split(/\r?\n/).filter((l) => l.length > 0).slice(-400);
      }
      const running = !!parsed.running && (!parsed.startedAt || (Date.now() - Number(parsed.startedAt)) < 30 * 60_000);
      return {
        action: 'app-upgrade',
        running,
        startedAt: Number(parsed.startedAt) || Date.now(),
        finishedAt: parsed.finishedAt ? Number(parsed.finishedAt) : null,
        ok: parsed.ok === true ? true : parsed.ok === false ? false : (running ? null : false),
        actor: parsed.actor || null,
        repo: parsed.repo || appSource.repo,
        branch: parsed.branch || appSource.branch,
        log: lines,
      };
    } catch {
      return appJob;
    }
  }

  async function checkApp() {
    const at = Date.now();
    const current = config.mock ? mockApp.installedCommit : (config.build?.commit || null);
    try {
      if (config.mock) {
        const latest = mockApp.latestCommit;
        const available = !commitsMatch(current, latest);
        appCheck = {
          at,
          current,
          latest,
          shortLatest: latest.slice(0, 7),
          message: mockApp.latestMessage,
          date: mockApp.latestDate,
          available,
          error: null,
        };
        return appCheck;
      }
      const url = `https://api.github.com/repos/${appSource.repo}/commits/${encodeURIComponent(appSource.branch)}`;
      const res = await fetch(url, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `WireGuardUI/${config.version || '2'}`,
        },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`GitHub answered HTTP ${res.status}`);
      const parsed = parseGithubCommit(await res.json());
      if (!parsed) throw new Error('GitHub returned an invalid commit response');
      appCheck = {
        at,
        current,
        latest: parsed.commit,
        shortLatest: parsed.shortCommit,
        message: parsed.message,
        date: parsed.date,
        available: current ? !commitsMatch(current, parsed.commit) : false,
        error: null,
      };
    } catch (err) {
      appCheck = {
        at,
        current,
        latest: null,
        shortLatest: null,
        message: '',
        date: null,
        available: false,
        error: err.message,
      };
    }
    return appCheck;
  }

  /**
   * Check for both wireguard-tools package updates and newer WireGuard UI commits.
   * `refresh` re-downloads the package lists first (slower; used by the "Check now" button).
   */
  function check(opts) {
    if (!checking) {
      checking = Promise.all([doCheck(opts), checkApp()])
        .then(([pkg]) => pkg)
        .finally(() => { checking = null; });
    }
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
  const supportsAppUpgrade = () => {
    if (config.mock) return true;
    if (container || process.platform !== 'linux') return false;
    if (typeof process.getuid === 'function' && process.getuid() !== 0) return false;
    return !!resolveSelfUpdateScript();
  };

  /** Pull the latest WireGuard UI source archive and run install.sh in an isolated systemd unit. */
  function upgradeApp(actor) {
    const existing = readPersistedAppJob();
    if (existing && existing.running) return existing;
    if (!supportsAppUpgrade()) {
      throw Object.assign(new Error(container
        ? 'This runs in a container: pull the new image and recreate the container (docker compose pull && docker compose up -d).'
        : 'Automatic app updates require running WireGuard UI as root on a Linux host with the self-update script installed.'), { status: 409 });
    }
    const startedAt = Date.now();
    if (config.mock) {
      appJob = {
        action: 'app-upgrade',
        running: true,
        startedAt,
        finishedAt: null,
        ok: null,
        actor,
        repo: appSource.repo,
        branch: appSource.branch,
        log: [],
      };
      const say = (line) => {
        appJob.log.push(line);
        if (appJob.log.length > 400) appJob.log.splice(0, appJob.log.length - 400);
      };
      (async () => {
        const steps = [
          `Starting WireGuard UI full update...`,
          `Source: ${appSource.tarball}`,
          '==> Downloading latest source archive',
          '==> Extracting source archive',
          '==> Running latest installer (preserving data, settings and active VPN tunnels)',
          '==> Building the web UI',
          '==> Installing WireGuard UI',
          '==> Starting up',
          '    ✓ Web UI is responding',
          'WireGuard UI update completed successfully.',
        ];
        for (const line of steps) {
          await new Promise((r) => setTimeout(r, 250));
          say(line);
        }
        mockApp.installedCommit = mockApp.latestCommit.slice(0, 7);
        appJob.ok = true;
        await checkApp();
        onEvent('server.update', `WireGuard UI updated to ${mockApp.installedCommit}`, actor);
      })().catch((err) => {
        say(`Error: ${err.message}`);
        appJob.ok = false;
        onEvent('server.update', `WireGuard UI update failed: ${err.message}`, actor);
      }).finally(() => {
        appJob.running = false;
        appJob.finishedAt = Date.now();
      });
      return appJob;
    }

    const script = resolveSelfUpdateScript();
    if (dataDir) {
      fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
      const initState = {
        action: 'app-upgrade',
        running: true,
        ok: null,
        startedAt,
        finishedAt: null,
        exitCode: null,
        actor: String(actor || 'admin'),
        repo: appSource.repo,
        branch: appSource.branch,
      };
      const tmp = `${appStateFile}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify(initState) + '\n', { mode: 0o600 });
      fs.renameSync(tmp, appStateFile);
      fs.writeFileSync(appLogFile, `Queued WireGuard UI update from ${appSource.tarball}\n`, { mode: 0o600 });
    }

    const envMap = {
      WGUI_DATA_DIR: dataDir || '/var/lib/wireguard-ui',
      WGUI_TARBALL: appSource.tarball,
      WGUI_UPDATE_REPO: appSource.repo,
      WGUI_UPDATE_BRANCH: appSource.branch,
      WGUI_UPDATE_ACTOR: String(actor || 'admin'),
      WGUI_UPDATE_STARTED_AT: String(startedAt),
    };

    if (which('systemd-run') && exists('/run/systemd/system')) {
      const unitName = `wireguard-ui-self-update-${startedAt}`;
      const args = [
        `--unit=${unitName}`,
        '--collect',
        '--no-block',
        '--property=Type=oneshot',
        ...Object.entries(envMap).map(([k, v]) => `--setenv=${k}=${v}`),
        '/bin/bash',
        script,
      ];
      execFile('systemd-run', args, { timeout: 15_000 }, (err, _stdout, stderr) => {
        if (err) {
          const msg = String(stderr || err.message || 'systemd-run failed').trim();
          log.error(`Could not launch WireGuard UI self-update: ${msg}`);
          if (appLogFile) fs.appendFileSync(appLogFile, `Error starting update unit: ${msg}\n`, { mode: 0o600 });
          if (appStateFile) {
            fs.writeFileSync(appStateFile, JSON.stringify({
              action: 'app-upgrade', running: false, ok: false, startedAt, finishedAt: Date.now(), exitCode: 1,
              actor: String(actor || 'admin'), repo: appSource.repo, branch: appSource.branch,
            }) + '\n', { mode: 0o600 });
          }
        }
      });
    } else {
      const child = spawn('/bin/bash', [script], {
        detached: true,
        stdio: 'ignore',
        env: { ...process.env, ...envMap },
      });
      child.unref();
    }

    return readPersistedAppJob();
  }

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
    checkApp,
    upgrade,
    upgradeApp,
    supportsUpgrade,
    supportsAppUpgrade,
    rebootRequired,
    state: () => ({
      lastCheck,
      appCheck,
      job,
      appJob: readPersistedAppJob(),
      checking: !!checking,
      supportsUpgrade: supportsUpgrade(),
      supportsAppUpgrade: supportsAppUpgrade(),
      appSource,
      packageManager: pm,
      container,
    }),
    updateAvailable: () => !!(lastCheck?.available || appCheck?.available),
    /** Look for updates shortly after start and then once a day (from the local package lists). */
    start() {
      const tick = () => check({ refresh: false }).catch(() => {});
      setTimeout(tick, config.mock ? 3000 : 120_000).unref?.();
      timer = setInterval(tick, 24 * 3600_000);
      timer.unref?.();
    },
    stop() { clearInterval(timer); },
  };
}

module.exports = {
  createUpdater,
  inContainer,
  parseToolsVersion,
  parseAptPolicy,
  parseDnfCheck,
  parseZypperUpdates,
  parseApkVersion,
  resolveAppUpdateSource,
  parseGithubCommit,
  commitsMatch,
};
