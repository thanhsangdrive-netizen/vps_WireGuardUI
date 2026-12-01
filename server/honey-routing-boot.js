'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 15000, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr || err.message).trim()));
      else resolve(String(stdout || '').trim());
    });
  });
}

function loadConfiguredProfiles(file) {
  if (!fs.existsSync(file)) return [];
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (err) { throw new Error('Cannot parse persisted Honey routing profiles: ' + err.message); }
  if (!Array.isArray(parsed)) throw new Error('Persisted Honey routing profiles must be an array');
  return parsed.filter((p) => p && p.configured === true).map((p) => {
    const subnet = String(p.subnet || '');
    const priority = Number(p.priority);
    if (!/^\d{1,3}(?:\.\d{1,3}){3}\/(?:1[6-9]|2[0-9]|29)$/.test(subnet)
      || !Number.isInteger(priority) || priority < 1 || priority > 32764
      || !/^[a-zA-Z0-9_.-]{1,15}$/.test(String(p.interfaceName || ''))) {
      throw new Error('Invalid persisted Honey routing profile; refusing to start Docker without its guard');
    }
    return { subnet, priority: priority + 1, interfaceName: String(p.interfaceName) };
  });
}

async function installGuardRules(profiles, execute = run) {
  const current = await execute('ip', ['-4', 'rule', 'show']);
  const lines = current.split('\n').filter(Boolean);
  for (const p of profiles) {
    const exact = lines.some((line) => {
      const match = /^\s*(\d+):\s+from\s+(\S+)\s+unreachable(?:\s|$)/.exec(line);
      return match && Number(match[1]) === p.priority && match[2] === p.subnet;
    });
    if (exact) continue;
    const occupied = lines.some((line) => {
      const match = /^\s*(\d+):/.exec(line);
      return match && Number(match[1]) === p.priority;
    });
    if (occupied) throw new Error('Routing rule priority ' + p.priority + ' is occupied; refusing to start Docker');
    await execute('ip', ['-4', 'rule', 'add', 'priority', String(p.priority), 'from', p.subnet, 'unreachable']);
    lines.push(p.priority + ': from ' + p.subnet + ' unreachable');
  }
}

async function main() {
  const dataDir = path.resolve(process.env.WGUI_DATA_DIR || '/var/lib/wireguard-ui');
  const file = path.join(dataDir, 'honey-routing.json');
  const profiles = loadConfiguredProfiles(file);
  await installGuardRules(profiles);
  console.log('Honey routing boot guard ready (' + profiles.length + ' profile(s))');
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Honey routing boot guard failed:', err.message);
    process.exitCode = 1;
  });
}

module.exports = { loadConfiguredProfiles, installGuardRules };
