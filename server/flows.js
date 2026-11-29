'use strict';

// Reads finished connections from the kernel's connection tracker (`conntrack -E -e DESTROY`):
// who connected where, on which port, and how many bytes went each way. Needs the conntrack tool
// and byte accounting (net.netfilter.nf_conntrack_acct = 1), which the monitor switches on.

const { spawn: nodeSpawn } = require('node:child_process');
const readline = require('node:readline');
const { canonicalIp } = require('./dns');

const PROTOCOLS = new Set(['tcp', 'udp', 'icmp', 'icmpv6', 'sctp', 'dccp', 'udplite', 'gre']);

/**
 * One conntrack event line, e.g.
 *   [1700000000.123456]	[DESTROY] tcp      6 src=10.8.0.2 dst=93.184.216.34 sport=50432 dport=443 packets=12 bytes=1500
 *   src=93.184.216.34 dst=203.0.113.10 sport=443 dport=50432 packets=10 bytes=9000 [ASSURED] delta-time=30
 * The first src/dst/ports/bytes are the original direction (client -> internet), the second the reply.
 */
function parseConntrackLine(line) {
  const text = String(line || '');
  if (!text.includes('src=')) return null;
  const tsMatch = /^\s*\[(\d+)\.(\d+)\]/.exec(text);
  const ts = tsMatch ? Number(tsMatch[1]) * 1000 + Math.floor(Number(`0.${tsMatch[2]}`) * 1000) : Date.now();
  const tokens = text.replace(/\[[^\]]*\]/g, ' ').trim().split(/\s+/);
  let proto = null;
  const orig = {};
  const reply = {};
  let extra = {};
  for (const tok of tokens) {
    const eq = tok.indexOf('=');
    if (eq < 0) {
      if (!proto && PROTOCOLS.has(tok)) proto = tok;
      continue;
    }
    const k = tok.slice(0, eq);
    const v = tok.slice(eq + 1);
    if (k === 'delta-time') { extra = { ...extra, duration: Number(v) * 1000 }; continue; }
    if (!['src', 'dst', 'sport', 'dport', 'packets', 'bytes', 'type'].includes(k)) continue;
    // The reply tuple starts at the second "src="
    const side = k === 'src' && 'src' in orig ? reply : 'src' in reply ? reply : orig;
    if (!(k in side)) side[k] = v;
  }
  if (!proto || !orig.src || !orig.dst) return null;
  const portless = proto === 'icmp' || proto === 'icmpv6' || proto === 'gre';
  return {
    ts,
    proto,
    src: canonicalIp(orig.src),
    dst: canonicalIp(orig.dst),
    sport: portless ? 0 : Number(orig.sport) || 0,
    dport: portless ? 0 : Number(orig.dport) || 0,
    up: Number(orig.bytes) || 0,
    down: Number(reply.bytes) || 0,
    duration: extra.duration || null,
  };
}

/**
 * Runs one `conntrack -E` for every address family. There is no `-f` on purpose: conntrack 1.4.6
 * (Ubuntu 22.04, Debian 11) rejects it in event mode, and without it IPv4 and IPv6 both arrive.
 * @param {object} o
 * @param {(flow: object) => void} o.onFlow
 */
function createFlowWatcher({ log, onFlow, spawn = nodeSpawn, bin = 'conntrack' }) {
  const state = { running: false, error: null, events: 0, startedAt: null };
  let current = null; // { child, attempt }
  let stopped = true;
  let timer = null;

  function launch(attempt = 0) {
    if (stopped) return;
    let child;
    try {
      child = spawn(bin, ['-E', '-e', 'DESTROY', '-o', 'timestamp', '-b', '8388608'], { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      state.error = err.message;
      return;
    }
    const entry = { child, attempt };
    current = entry;
    let stderr = '';
    child.stderr?.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      const f = parseConntrackLine(line);
      if (!f) return;
      state.events++;
      state.running = true;
      state.error = null;
      entry.attempt = 0;
      try { onFlow(f); } catch (err) { log.warn(`Flow handler: ${err.message}`); }
    });
    const retry = (why) => {
      if (current !== entry) return;
      current = null;
      if (stopped) return;
      state.running = false;
      state.error = why;
      if (entry.attempt === 0) log.warn(`Connection log: ${why}`);
      const delay = Math.min(60_000, 5000 * 2 ** Math.min(entry.attempt, 4));
      timer = setTimeout(() => { timer = null; launch(entry.attempt + 1); }, delay);
      timer.unref?.();
    };
    child.on('error', (err) => retry(err.code === 'ENOENT' ? 'the conntrack tool is not installed' : err.message));
    child.on('exit', (code) => retry(stderr.trim().split('\n').pop() || `conntrack exited (${code})`));
    state.running = true;
  }

  return {
    start() {
      if (!stopped) return;
      stopped = false;
      state.startedAt = Date.now();
      launch();
    },
    stop() {
      stopped = true;
      if (timer) { clearTimeout(timer); timer = null; }
      const e = current;
      current = null;
      e?.child.kill();
      state.running = false;
    },
    status: () => ({ ...state }),
  };
}

module.exports = { createFlowWatcher, parseConntrackLine };
