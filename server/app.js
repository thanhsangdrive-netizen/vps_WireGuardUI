'use strict';

const path = require('node:path');
const { HttpError, json, readJson, parseCookies, createRouter, createStatic, clientIp } = require('./http');
const auth = require('./auth');
const { registerRoutes } = require('./routes');
const { registerMonitorRoutes } = require('./routes-monitor');
const { registerWatchdogRoutes } = require('./watchdog');
const { registerHoneyPeerRoutes } = require('./honey-peers');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

function createApp({ config, store, vpn, collector, updater = null, monitor = null, log }) {
  const router = createRouter();
  registerRoutes(router, { config, store, vpn, collector, updater, monitor, log });
  if (monitor) registerMonitorRoutes(router, { store, monitor });
  registerWatchdogRoutes(router, { config, store });
  registerHoneyPeerRoutes(router, { config });
  const serveStatic = createStatic(PUBLIC_DIR);

  function currentUser(req) {
    const token = parseCookies(req.headers.cookie)[auth.COOKIE];
    if (!token) return null;
    const tokenHash = auth.sha256(token);
    const s = store.getAuthSession(tokenHash);
    if (!s || s.expires_at < Date.now()) return null;
    return { id: s.user_id, username: s.username, tokenHash };
  }

  return async function handle(req, res) {
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      return json(res, 400, { error: 'Bad request' });
    }
    const { pathname } = url;

    try {
      if (pathname.startsWith('/api/')) {
        const m = router.match(req.method, pathname);
        if (!m) throw new HttpError(404, 'Not found');
        if (m.methodNotAllowed) throw new HttpError(405, 'Method not allowed');
        if (m.badRequest) throw new HttpError(400, 'Bad request');
        // Custom header => browsers must preflight cross-site requests, which we never allow (CSRF guard).
        // Routes authorised only by a secret token in the URL (setup commands) use no cookies, so they are exempt.
        if (req.method !== 'GET' && !m.route.opts.tokenAuth && req.headers['x-requested-with'] !== 'wireguard-ui') {
          throw new HttpError(403, 'Missing X-Requested-With header');
        }
        const user = currentUser(req);
        if (!m.route.opts.public && !user) throw new HttpError(401, 'Please sign in');
        const body = req.method === 'POST' || req.method === 'PUT' ? await readJson(req) : {};
        const ctx = {
          req,
          res,
          url,
          params: m.params,
          query: Object.fromEntries(url.searchParams),
          body,
          user,
          ip: clientIp(req, config.trustProxy),
        };
        const result = await m.route.handler(ctx);
        if (!res.headersSent) json(res, 200, result === undefined ? { ok: true } : result);
        return;
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');
      // Public client share page
      if (/^\/s\/[A-Za-z0-9_-]+$/.test(pathname)) {
        serveStatic(req, res, '/share.html');
        return;
      }
      if (serveStatic(req, res, pathname)) return;
      // Single page app: unknown paths get the shell
      serveStatic(req, res, '/index.html');
    } catch (err) {
      if (res.headersSent) return;
      if (err instanceof HttpError) {
        json(res, err.status, { error: err.message, ...err.extra });
      } else {
        log.error(err.stack || err.message);
        json(res, 500, { error: 'Internal server error' });
      }
    }
  };
}

module.exports = { createApp };
