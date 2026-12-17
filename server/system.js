'use strict';

// Talks to the real WireGuard tooling (wg, wg-quick, systemctl). Linux only.

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { parseDump } = require('./wireguard');
const { canonicalCidr } = require('./ip');

/** A source from `ip rule show` ("10.8.0.5", "192.168.1.0/24") as a canonical CIDR. */
const exitSource = (s) => canonicalCidr(s.includes('/') ? s : `${s}/${s.includes(':') ? 128 : 32}`) || s;

function run(cmd, args, { timeout = 30_000, input = null } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(cmd, args, { timeout, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const detail = String(stderr || '').trim() || err.message;
        reject(new Error(`${cmd} ${args.join(' ')} failed: ${detail}`));
      } else {
        resolve(String(stdout));
      }
    });
    if (input !== null) child.stdin.end(input);
  });
}

function createSystemController({ config, log }) {
  const confPath = (iface) => path.join(config.wgDir, `${iface}.conf`);
  let systemd = null;

  /**
   * Host firewalls that keep their own rule tables (firewalld, ufw) are not affected by
   * the iptables rules in PostUp, so open the WireGuard port there too. Idempotent.
   */
  async function allowPort(port) {
    const spec = `${port}/udp`;
    try {
      await run('firewall-cmd', ['--state'], { timeout: 10_000 });
      await run('firewall-cmd', ['--add-port', spec]);
      await run('firewall-cmd', ['--permanent', '--add-port', spec]);
      return;
    } catch { /* firewalld not running */ }
    try {
      const status = await run('ufw', ['status'], { timeout: 10_000 });
      if (/Status: active/.test(status)) await run('ufw', ['allow', spec]);
    } catch { /* ufw not installed */ }
  }

  function useSystemd() {
    if (systemd === null) {
      if (config.serviceMode === 'systemd') systemd = true;
      else if (config.serviceMode === 'wg-quick') systemd = false;
      // The wg-quick@ unit only reads /etc/wireguard
      else systemd = fs.existsSync('/run/systemd/system') && path.resolve(config.wgDir) === '/etc/wireguard';
    }
    return systemd;
  }

  const ctl = {
    mock: false,

    async check() {
      const v = await run('wg', ['--version']);
      return v.trim();
    },

    isUp(iface) {
      return fs.existsSync(`/sys/class/net/${iface}`);
    },

    readConfig(iface) {
      try { return fs.readFileSync(confPath(iface), 'utf8'); } catch { return null; }
    },

    async writeConfig(iface, text) {
      await fsp.mkdir(config.wgDir, { recursive: true, mode: 0o700 });
      const file = confPath(iface);
      const tmp = `${file}.tmp-${process.pid}`;
      await fsp.writeFile(tmp, text, { mode: 0o600 });
      await fsp.rename(tmp, file);
    },

    async backupConfig(iface) {
      const file = confPath(iface);
      if (!fs.existsSync(file)) return null;
      const dest = `${file}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
      await fsp.copyFile(file, dest);
      return dest;
    },

    /** Bring the interface down using the config currently on disk (runs its PostDown). */
    async stop(iface) {
      if (useSystemd()) await run('systemctl', ['stop', `wg-quick@${iface}`]).catch(() => {});
      if (ctl.isUp(iface)) {
        await run('wg-quick', ['down', confPath(iface)]).catch((e) => log.warn(e.message));
      }
      // Last resort, e.g. an interface created by something else with no config file
      if (ctl.isUp(iface)) await run('ip', ['link', 'delete', 'dev', iface]).catch((e) => log.warn(e.message));
    },

    async start(iface, settings = {}) {
      if (settings.port) await allowPort(settings.port);
      if (useSystemd()) {
        await run('systemctl', ['enable', `wg-quick@${iface}`]).catch((e) => log.warn(e.message));
        // A unit left in "failed" state refuses nothing, but reset it for clean status output
        await run('systemctl', ['reset-failed', `wg-quick@${iface}`]).catch(() => {});
        await run('systemctl', ['start', `wg-quick@${iface}`]);
      } else {
        await run('wg-quick', ['up', confPath(iface)]);
      }
    },

    async restart(iface, settings = {}) {
      await ctl.stop(iface);
      await ctl.start(iface, settings);
    },

    /** Apply peer changes without dropping existing connections. */
    async sync(iface) {
      if (!ctl.isUp(iface)) return ctl.restart(iface);
      const stripped = await run('wg-quick', ['strip', confPath(iface)]);
      const tmp = path.join(config.wgDir, `.${iface}.sync.conf`);
      await fsp.writeFile(tmp, stripped, { mode: 0o600 });
      try {
        await run('wg', ['syncconf', iface, tmp]);
      } finally {
        await fsp.rm(tmp, { force: true });
      }
    },

    /**
     * `wg syncconf` updates peers but not kernel routes (only `wg-quick up` adds those),
     * so networks routed behind a client are added/removed here, like wg-quick would.
     */
    async syncRoutes(iface, settings, { add = [], remove = [] }) {
      const table = String(settings.table ?? '').trim();
      if (table === 'off') return;
      const tableArgs = table && table !== 'auto' ? ['table', table] : [];
      for (const cidr of remove) {
        const fam = cidr.includes(':') ? '-6' : '-4';
        await run('ip', [fam, 'route', 'del', cidr, 'dev', iface, ...tableArgs]).catch(() => {});
      }
      for (const cidr of add) {
        const fam = cidr.includes(':') ? '-6' : '-4';
        await run('ip', [fam, 'route', 'replace', cidr, 'dev', iface, ...tableArgs])
          .catch((e) => log.warn(`Could not add route ${cidr}: ${e.message}`));
      }
    },

    /**
     * Per-client firewall: replace the rules of the WGUI-<iface> chain in one atomic
     * iptables-restore. Creates the chain and the jumps if PostUp did not (custom hooks,
     * or a config written by an older version).
     */
    async syncFirewall(iface, rules) {
      const chain = `WGUI-${iface}`;
      const families = [['iptables', 'iptables-restore', rules.v4, true], ['ip6tables', 'ip6tables-restore', rules.v6, false]];
      for (const [bin, restore, list, required] of families) {
        try {
          await run(bin, ['-w', '-N', chain]).catch(() => {}); // already exists
          for (const parent of ['FORWARD', 'INPUT']) {
            const present = await run(bin, ['-w', '-C', parent, '-i', iface, '-j', chain]).then(() => true, () => false);
            if (!present) await run(bin, ['-w', '-I', parent, '-i', iface, '-j', chain]);
          }
          const text = [`*filter`, `:${chain} - [0:0]`, ...list.map((r) => `-A ${chain} ${r}`), 'COMMIT', ''].join('\n');
          await run(restore, ['-w', '--noflush'], { input: text });
        } catch (err) {
          // IPv4 rules must not silently fail open; IPv6 may be missing on the host
          if (required && list.length) throw new Error(`Client firewall rules could not be applied: ${err.message}`);
          if (list.length) log.warn(`IPv6 client firewall rules on ${iface}: ${err.message}`);
        }
      }
    },

    /**
     * Internet exit (see exit.js). spec null removes the rules and empties the table. Otherwise:
     * the exit peer also gets 0.0.0.0/0 (first, so nothing is routed to it before it accepts it),
     * the table sends IPv4 into the interface and refuses IPv6, and each source gets two rules.
     * In strict mode an unreachable route stays behind the interface route, so traffic never
     * falls back to this server's own internet while the interface is being restarted.
     */
    async syncExit(iface, spec, { table, prio }) {
      const T = String(table);
      if (spec) await run('wg', ['set', iface, 'peer', spec.peer, 'allowed-ips', spec.allowed.join(',')]);
      for (const fam of ['-4', '-6']) {
        const want = spec ? (fam === '-4' ? spec.v4 : spec.v6) : [];
        const have = new Map([[prio, new Set()], [prio + 1, new Set()]]);
        const listing = await run('ip', [fam, 'rule', 'show']).catch(() => '');
        for (const line of listing.split('\n')) {
          const m = /^(\d+):\s+from (\S+)/.exec(line.trim());
          if (m && have.has(Number(m[1]))) have.get(Number(m[1])).add(exitSource(m[2]));
        }
        for (const [p, set] of have) {
          for (const src of set) {
            if (!want.includes(src)) await run('ip', [fam, 'rule', 'del', 'priority', String(p), 'from', src]).catch(() => {});
          }
        }
        if (!want.length) {
          await run('ip', [fam, 'route', 'flush', 'table', T]).catch(() => {});
          continue;
        }
        if (fam === '-4') {
          await run('ip', ['-4', 'route', 'replace', 'default', 'dev', iface, 'table', T]);
          if (spec.strict) await run('ip', ['-4', 'route', 'replace', 'unreachable', 'default', 'metric', '4096', 'table', T]);
          else await run('ip', ['-4', 'route', 'del', 'unreachable', 'default', 'metric', '4096', 'table', T]).catch(() => {});
        } else {
          await run('ip', ['-6', 'route', 'replace', 'unreachable', 'default', 'table', T]);
        }
        for (const src of want) {
          if (!have.get(prio).has(src)) await run('ip', [fam, 'rule', 'add', 'priority', String(prio), 'from', src, 'lookup', 'main', 'suppress_prefixlength', '0']);
          if (!have.get(prio + 1).has(src)) await run('ip', [fam, 'rule', 'add', 'priority', String(prio + 1), 'from', src, 'lookup', T]);
        }
      }
    },

    /** Stop an interface for good and delete its config (used when an interface is removed). */
    async remove(iface) {
      await ctl.stop(iface);
      if (useSystemd()) await run('systemctl', ['disable', `wg-quick@${iface}`]).catch(() => {});
      await fsp.rm(confPath(iface), { force: true });
    },

    async dump(iface) {
      if (!ctl.isUp(iface)) return { up: false, iface: null, peers: [] };
      const out = await run('wg', ['show', iface, 'dump']);
      return { up: true, ...parseDump(out) };
    },

    async detectWanIface() {
      try {
        const out = await run('ip', ['-4', 'route', 'show', 'default']);
        const m = /\bdev\s+(\S+)/.exec(out);
        return m ? m[1] : null;
      } catch {
        return null;
      }
    },

    /** Connected IPv4 CIDRs on the host's default-route uplink NIC(s) (e.g. Oracle 10.0.0.0/24). */
    async detectHostSubnets() {
      try {
        const out = await run('ip', ['-4', 'route', 'show', 'default']);
        const devs = new Set();
        for (const line of out.split('\n')) {
          const m = /\bdev\s+(\S+)/.exec(line);
          if (!m) continue;
          const dev = m[1];
          if (/^(?:wg|docker|br-|veth|lo)/.test(dev)) continue;
          devs.add(dev);
        }
        const subnets = new Set();
        for (const dev of devs) {
          const routes = await run('ip', ['-4', 'route', 'show', 'dev', dev]).catch(() => '');
          for (const line of routes.split('\n')) {
            const parts = line.trim().split(/\s+/);
            if (!parts.length || parts[0] === 'default' || !parts[0].includes('/')) continue;
            if (!/\bscope\s+link\b/.test(line) && !/\bproto\s+kernel\b/.test(line)) continue;
            const cidr = canonicalCidr(parts[0]);
            if (cidr) subnets.add(cidr);
          }
        }
        return [...subnets];
      } catch {
        return [];
      }
    },
  };
  return ctl;
}

module.exports = { createSystemController, run };
