'use strict';

// Single sign-on with Google, GitHub or any OpenID Connect provider (Authentik,
// Authelia, Keycloak, Microsoft Entra ID, Okta…). Authorization-code flow with PKCE;
// the identity is read from the provider over TLS with the access token we got
// directly from its token endpoint. Only addresses on the allow-list can sign in.

const crypto = require('node:crypto');
const auth = require('./auth');
const { HttpError, parseCookies, isHttps, appendCookie } = require('./http');

const TYPES = {
  google: { label: 'Google', issuer: 'https://accounts.google.com', scope: 'openid email profile' },
  github: { label: 'GitHub', scope: 'read:user user:email' },
  oidc: { label: 'Single sign-on', scope: 'openid email profile' },
};
const GITHUB = {
  authorization_endpoint: 'https://github.com/login/oauth/authorize',
  token_endpoint: 'https://github.com/login/oauth/access_token',
};
const STATE_COOKIE = 'wgui_sso';
const FLOW_MS = 10 * 60_000;
const UNUSABLE_PASSWORD = 'sso$no-password';

const b64url = (buf) => Buffer.from(buf).toString('base64url');

function isHttpUrl(v, { allowLocalHttp = true } = {}) {
  try {
    const u = new URL(v);
    if (u.protocol === 'https:') return true;
    // Plain http only for a provider on this machine (testing, or behind the same proxy)
    return allowLocalHttp && u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  } catch {
    return false;
  }
}

/** "alice@example.com, @example.org" -> normalised list; throws on bad entries. */
function parseAllowList(text) {
  const items = String(text || '').split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
  for (const it of items) {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(it) && !/^@[^@\s]+\.[^@\s]+$/.test(it)) {
      throw new HttpError(400, `"${it}" is not an email address or @domain`, { field: 'allowed' });
    }
  }
  return [...new Set(items)];
}

function allowed(list, email) {
  const e = String(email || '').toLowerCase();
  if (!e.includes('@')) return false;
  const domain = e.slice(e.lastIndexOf('@'));
  return list.includes(e) || list.includes(domain);
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(10_000), headers: { Accept: 'application/json', 'User-Agent': 'wireguard-ui', ...(opts.headers || {}) } });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = null; }
  if (!res.ok || !data) throw new Error(`${new URL(url).host} answered ${res.status}${data && (data.error_description || data.error) ? `: ${data.error_description || data.error}` : ''}`);
  return data;
}

function createSso({ store, config, log }) {
  const flows = new Map(); // sha256(state) -> { providerId, verifier, redirectUri, expires }
  const discovery = new Map(); // issuer -> { at, doc }

  const load = () => store.getSetting('sso', { providers: [] });
  const save = (v) => store.setSetting('sso', v);
  const find = (id) => load().providers.find((p) => p.id === id);

  /** What the admin page shows (never the client secret). */
  const view = (p) => ({
    id: p.id, type: p.type, label: p.label, clientId: p.clientId, issuer: p.issuer || '',
    allowed: p.allowed, enabled: p.enabled, hasSecret: !!p.clientSecret,
  });

  function validate(input, existing = null) {
    const type = existing ? existing.type : String(input.type || '');
    if (!TYPES[type]) throw new HttpError(400, 'Choose Google, GitHub or OpenID Connect', { field: 'type' });
    const out = {
      id: existing ? existing.id : `${type}-${crypto.randomBytes(3).toString('hex')}`,
      type,
      label: String(input.label ?? existing?.label ?? TYPES[type].label).trim().slice(0, 40) || TYPES[type].label,
      clientId: String(input.clientId ?? existing?.clientId ?? '').trim(),
      clientSecret: String(input.clientSecret || '').trim() || existing?.clientSecret || '',
      issuer: type === 'oidc' ? String(input.issuer ?? existing?.issuer ?? '').trim().replace(/\/+$/, '') : (TYPES[type].issuer || ''),
      allowed: 'allowed' in input ? parseAllowList(input.allowed) : (existing?.allowed || []),
      enabled: 'enabled' in input ? !!input.enabled : (existing ? existing.enabled : true),
    };
    if (!out.clientId || out.clientId.length > 300) throw new HttpError(400, 'Enter the client ID from the provider', { field: 'clientId' });
    if (!out.clientSecret || out.clientSecret.length > 500) throw new HttpError(400, 'Enter the client secret from the provider', { field: 'clientSecret' });
    if (type === 'oidc' && !isHttpUrl(out.issuer)) throw new HttpError(400, 'Enter the issuer URL (https://…)', { field: 'issuer' });
    if (!out.allowed.length) throw new HttpError(400, 'List who may sign in: email addresses or @your-domain', { field: 'allowed' });
    return out;
  }

  function upsert(input, id = null, actor = null) {
    const cfg = load();
    const existing = id ? cfg.providers.find((p) => p.id === id) : null;
    if (id && !existing) throw new HttpError(404, 'Provider not found');
    const p = validate(input, existing);
    cfg.providers = existing ? cfg.providers.map((x) => (x.id === id ? p : x)) : [...cfg.providers, p];
    save(cfg);
    store.addEvent('auth.sso', `Single sign-on with ${p.label} ${existing ? 'updated' : 'added'}`, { actor });
    return view(p);
  }

  function remove(id, actor = null) {
    const cfg = load();
    const p = cfg.providers.find((x) => x.id === id);
    if (!p) throw new HttpError(404, 'Provider not found');
    cfg.providers = cfg.providers.filter((x) => x.id !== id);
    save(cfg);
    store.addEvent('auth.sso', `Single sign-on with ${p.label} removed`, { actor });
  }

  async function endpoints(p) {
    if (p.type === 'github') return GITHUB;
    const hit = discovery.get(p.issuer);
    if (hit && Date.now() - hit.at < 3600_000) return hit.doc;
    const doc = await fetchJson(`${p.issuer}/.well-known/openid-configuration`);
    for (const k of ['authorization_endpoint', 'token_endpoint', 'userinfo_endpoint']) {
      if (!isHttpUrl(doc[k])) throw new Error(`The provider's discovery document has no valid ${k}`);
    }
    discovery.set(p.issuer, { at: Date.now(), doc });
    return doc;
  }

  function baseUrl(req) {
    const configured = store.getSetting('publicUrl', '');
    if (configured) return configured.replace(/\/+$/, '');
    const proto = isHttps(req, config.trustProxy) ? 'https' : 'http';
    return `${proto}://${req.headers.host}`;
  }
  const callbackUrl = (req) => `${baseUrl(req)}/api/auth/sso/callback`;

  /** Step 1: send the browser to the provider. Returns the URL to redirect to. */
  async function start(ctx) {
    const p = find(ctx.params.id);
    if (!p || !p.enabled) throw new HttpError(404, 'This sign-in method is not available');
    const ep = await endpoints(p);
    const state = auth.randomToken(24);
    const verifier = auth.randomToken(48);
    const redirectUri = callbackUrl(ctx.req);
    const now = Date.now();
    for (const [k, v] of flows) if (v.expires < now) flows.delete(k);
    if (flows.size > 500) throw new HttpError(429, 'Too many sign-ins in progress. Try again in a few minutes.');
    flows.set(auth.sha256(state), { providerId: p.id, verifier, redirectUri, expires: now + FLOW_MS });
    const q = new URLSearchParams({
      response_type: 'code',
      client_id: p.clientId,
      redirect_uri: redirectUri,
      scope: TYPES[p.type].scope,
      state,
      code_challenge: b64url(crypto.createHash('sha256').update(verifier).digest()),
      code_challenge_method: 'S256',
    });
    if (p.type === 'google') q.set('prompt', 'select_account');
    // SameSite=Lax: the provider sends the browser back with a top-level GET
    appendCookie(ctx.res, `${STATE_COOKIE}=${state}; Path=/api/auth/sso; Max-Age=${FLOW_MS / 1000}; HttpOnly; SameSite=Lax${isHttps(ctx.req, config.trustProxy) ? '; Secure' : ''}`);
    return `${ep.authorization_endpoint}${ep.authorization_endpoint.includes('?') ? '&' : '?'}${q}`;
  }

  async function identity(p, ep, accessToken) {
    const authz = { Authorization: `Bearer ${accessToken}` };
    if (p.type === 'github') {
      const user = await fetchJson('https://api.github.com/user', { headers: authz });
      const emails = await fetchJson('https://api.github.com/user/emails', { headers: authz });
      const verified = Array.isArray(emails) ? emails.filter((e) => e.verified) : [];
      // Any verified address of the account may match the allow-list; the primary one is preferred
      const list = verified.sort((a, b) => Number(b.primary) - Number(a.primary)).map((e) => String(e.email).toLowerCase());
      return { subject: String(user.id), emails: list, name: user.login };
    }
    const info = await fetchJson(ep.userinfo_endpoint, { headers: authz });
    if (!info.sub) throw new Error('The provider did not say who signed in');
    // Google always sends email_verified; self-hosted providers may leave it out (the admin owns those accounts)
    const verified = p.type === 'google' ? info.email_verified === true : info.email_verified !== false;
    return { subject: String(info.sub), emails: verified && info.email ? [String(info.email).toLowerCase()] : [], name: info.preferred_username || info.name };
  }

  /** Step 2: the provider sent the browser back. Returns the signed-in user. */
  async function callback(ctx) {
    const { state, code, error, error_description: desc } = ctx.query;
    const cookieState = parseCookies(ctx.req.headers.cookie)[STATE_COOKIE];
    appendCookie(ctx.res, `${STATE_COOKIE}=; Path=/api/auth/sso; Max-Age=0; HttpOnly; SameSite=Lax`);
    const flow = state && flows.get(auth.sha256(state));
    if (state) flows.delete(auth.sha256(state));
    if (!flow || flow.expires < Date.now() || !cookieState || cookieState !== state) {
      throw new Error('This sign-in link expired or was opened in another browser. Try again.');
    }
    const p = find(flow.providerId);
    if (!p || !p.enabled) throw new Error('This sign-in method was turned off');
    if (error) throw new Error(`${p.label} did not sign you in: ${String(desc || error).slice(0, 200)}`);
    if (!code) throw new Error('The provider sent no authorization code');
    const ep = await endpoints(p);
    const tokens = await fetchJson(ep.token_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: String(code),
        redirect_uri: flow.redirectUri,
        client_id: p.clientId,
        client_secret: p.clientSecret,
        code_verifier: flow.verifier,
      }),
    });
    if (!tokens.access_token) throw new Error('The provider sent no access token');
    const who = await identity(p, ep, tokens.access_token);
    const email = who.emails.find((e) => allowed(p.allowed, e));
    if (!email) {
      store.addEvent('auth.fail', `Single sign-on refused for ${who.emails[0] || who.name || 'an unknown account'} (${p.label}): not on the allow-list`);
      throw new Error(`${who.emails[0] || 'This account'} is not allowed to sign in here. Ask the administrator to add it.`);
    }
    const subject = `${p.id}:${who.subject}`;
    let user = store.getUserBySsoSubject(subject);
    if (!user) {
      const taken = store.getUserByName(email);
      if (taken) throw new Error(`A local account named "${email}" already exists`);
      store.createSsoUser(email, subject, UNUSABLE_PASSWORD);
      user = store.getUserBySsoSubject(subject);
      store.addEvent('auth.sso', `Account ${email} created on first sign-in with ${p.label}`, { actor: email });
    }
    return { user, provider: p };
  }

  return {
    publicList: () => load().providers.filter((p) => p.enabled).map((p) => ({ id: p.id, type: p.type, label: p.label })),
    list: () => load().providers.map(view),
    users: () => store.listUsers().filter((u) => u.sso_subject).map((u) => ({
      id: u.id, username: u.username, provider: find(u.sso_subject.split(':')[0])?.label || 'Removed provider', createdAt: u.created_at,
    })),
    upsert,
    remove,
    start,
    callback,
    callbackUrl,
  };
}

module.exports = { createSso, parseAllowList, allowed, TYPES };
