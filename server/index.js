'use strict';

// Everything this process creates (database, WAL/SHM files, configs, backups of
// configs) holds private keys: keep it readable by root only.
process.umask(0o077);

const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');

const config = require('./config');
const log = require('./log');
const auth = require('./auth');
const { openDb } = require('./db');
const { createStore } = require('./store');
const { createVpn } = require('./vpn');
const { createCollector } = require('./collector');
const { createUpdater } = require('./updates');
const { createMonitor } = require('./monitor');
const { createApp } = require('./app');

async function ensureAdmin(store) {
  if (store.countUsers() > 0) return;
  const password = config.adminPassword || (config.demo ? 'admin' : auth.randomPassword(16));
  store.createUser(config.adminUser, await auth.hashPassword(password));
  store.addEvent('auth', `Admin account "${config.adminUser}" created`);
  if (config.demo) {
    log.info(`Demo login: ${config.adminUser} / ${password}`);
  } else if (!config.adminPassword) {
    const file = path.join(config.dataDir, 'initial-admin-password.txt');
    fs.writeFileSync(file, `username: ${config.adminUser}\npassword: ${password}\n`, { mode: 0o600 });
    // Never write the password to the journal: logs are often readable by more people
    log.info(`Created admin user "${config.adminUser}". The password is in ${file} until you change it.`);
  }
}

async function main() {
  log.info(`WireGuard UI v${config.version}${config.build.commit ? ` (${config.build.commit})` : ''} starting${config.mock ? ' in MOCK mode (no system changes)' : ''}`);
  const db = openDb(config.dataDir);
  const store = createStore(db);
  await ensureAdmin(store);

  let controller;
  if (config.mock) {
    controller = require('./demo').createMockController({ log });
  } else {
    controller = require('./system').createSystemController({ config, log });
    try {
      log.info(`Using ${await controller.check()}`);
    } catch {
      log.error('The `wg` command was not found. Install wireguard-tools (the installer does this for you).');
    }
  }

  const vpn = createVpn({ config, store, controller, log });
  await vpn.init();
  if (config.demo) {
    await require('./demo').seedDemo({ store, vpn, controller, log });
    await vpn.apply().catch(() => {});
  }

  const collector = createCollector({ config, store, vpn, log });
  collector.start();

  // Internet exits: routing for the devices that go out through another server
  const exits = require('./exit').createExitRouting({ store, vpn, controller, collector, log });
  exits.start();

  const monitorNet = config.mock
    ? require('./monitor-net').createMockMonitorNet()
    : require('./monitor-net').createMonitorNet({ run: require('./system').run, log });
  if (config.demo) {
    const demoMonitor = require('./demo-monitor');
    demoMonitor.seedMonitoringDemo({ store, log });
    setInterval(() => demoMonitor.simulateMonitoring({ store, collector }), 60_000).unref();
  }
  const monitor = createMonitor({ config, store, vpn, net: monitorNet, log });
  monitor.start();

  const updater = createUpdater({ config, log, onEvent: (type, message, actor) => store.addEvent(type, message, { actor }) });
  updater.start();

  const handler = createApp({ config, store, vpn, collector, updater, monitor, log });
  let server;
  let scheme = 'http';
  if (config.tlsCert && config.tlsKey) {
    server = https.createServer({ cert: fs.readFileSync(config.tlsCert), key: fs.readFileSync(config.tlsKey) }, handler);
    scheme = 'https';
  } else {
    server = http.createServer(handler);
    if (!config.mock && !['127.0.0.1', '::1', 'localhost'].includes(config.bind)) {
      log.warn('The web UI is served over plain HTTP on a public address. Re-run the installer with --domain for HTTPS.');
    }
  }
  server.requestTimeout = 30_000;
  server.on('error', (err) => {
    log.error(`Web server error: ${err.message}`);
    process.exit(1);
  });
  server.listen(config.port, config.bind, () => {
    const host = config.bind === '0.0.0.0' ? 'your-server-ip' : config.bind;
    log.info(`Web UI ready at ${scheme}://${host}:${config.port}`);
  });

  let stopping = false;
  const shutdown = (sig) => {
    if (stopping) return;
    stopping = true;
    log.info(`${sig} received, shutting down`);
    collector.stop();
    exits.stop();
    updater.stop();
    server.close();
    // Drop the DNS redirect so clients keep resolving while the app is stopped
    const done = () => { db.close(); process.exit(0); };
    Promise.race([monitor.stop(), new Promise((r) => setTimeout(r, 3000))]).then(done, done);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  log.error(err.stack || err.message);
  process.exit(1);
});
