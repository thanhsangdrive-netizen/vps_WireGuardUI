'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { version, build } = require('./version');

const argv = new Set(process.argv.slice(2));

/** Read a secret from a file verbatim (no shell or systemd quoting rules apply). */
function readSecretFile(file) {
  if (!file) return '';
  try {
    return fs.readFileSync(file, 'utf8').replace(/\r?\n$/, '');
  } catch {
    return '';
  }
}
const env = process.env;

const int = (v, d) => {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : d;
};
const bool = (v) => ['1', 'true', 'yes', 'on'].includes(String(v || '').toLowerCase());

// Demo mode seeds sample clients + history and simulates traffic.
// Mock mode never touches the system (no `wg`, no iptables). It is forced on
// for anything that is not Linux so the UI can be developed on Windows/macOS.
const demo = argv.has('--demo') || bool(env.WGUI_DEMO);
const mock = demo || argv.has('--mock') || bool(env.WGUI_MOCK) || process.platform !== 'linux';
const devDataDir = path.join(__dirname, '..', demo ? 'data-demo' : 'data');

module.exports = {
  version,
  build, // { commit, date } of the git commit this runs from, or nulls when unknown
  mock,
  demo,

  // Web UI
  port: int(env.WGUI_PORT, 51821),
  bind: env.WGUI_BIND || (mock ? '127.0.0.1' : '0.0.0.0'),
  trustProxy: bool(env.WGUI_TRUST_PROXY),
  // Serve HTTPS directly (the installer creates a self-signed certificate by default)
  tlsCert: env.WGUI_TLS_CERT && fs.existsSync(env.WGUI_TLS_CERT) ? env.WGUI_TLS_CERT : '',
  tlsKey: env.WGUI_TLS_KEY && fs.existsSync(env.WGUI_TLS_KEY) ? env.WGUI_TLS_KEY : '',
  sessionDays: int(env.WGUI_SESSION_DAYS, 7),

  // Storage
  dataDir: path.resolve(env.WGUI_DATA_DIR || (mock ? devDataDir : '/var/lib/wireguard-ui')),
  wgDir: path.resolve(env.WGUI_WG_DIR || (mock ? path.join(devDataDir, 'wireguard') : '/etc/wireguard')),

  // On first start, import peers + server key from an existing (unmanaged) wg config
  importExisting: bool(env.WGUI_IMPORT_EXISTING),

  // How the interface is brought up: auto | systemd | wg-quick
  serviceMode: env.WGUI_SERVICE_MODE || 'auto',

  // App self-update source (pull latest code and run install.sh)
  updateRepo: env.WGUI_UPDATE_REPO || 'thanhsangdrive-netizen/vps_WireGuardUI',
  updateBranch: env.WGUI_UPDATE_BRANCH || 'main',
  updateTarball: env.WGUI_TARBALL || '',

  // Traffic collector
  pollMs: Math.max(1000, int(env.WGUI_POLL_MS, 5000)),

  // First admin account (only used when no user exists yet)
  adminUser: env.WGUI_ADMIN_USER || 'admin',
  adminPassword: env.WGUI_ADMIN_PASSWORD || readSecretFile(env.WGUI_ADMIN_PASSWORD_FILE),

  // Server defaults (only used on first start, editable later in Settings)
  defaults: {
    iface: env.WG_INTERFACE || 'wg0',
    host: env.WG_HOST || '',
    port: int(env.WG_PORT, 51820),
    address: env.WG_ADDRESS || '10.8.0.1/24',
    address6: env.WG_ADDRESS6 || '',
    dns: env.WG_DNS || '1.1.1.1, 1.0.0.1',
    mtu: int(env.WG_MTU, 0) || null,
    keepalive: int(env.WG_KEEPALIVE, 25),
    allowedIps: env.WG_ALLOWED_IPS || '0.0.0.0/0, ::/0',
    wanIface: env.WG_WAN_IFACE || '',
  },
};
