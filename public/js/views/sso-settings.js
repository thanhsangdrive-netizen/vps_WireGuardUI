// Settings → Single sign-on: Google, GitHub and OpenID Connect providers.

import { get, post, put, del } from '../api.js';
import { html, icon, button, on, modal, formData, showFormError, toast, confirmDialog, copyable, fmtDate, busy, t, th } from '../ui.js';

const TYPE_META = {
  google: { label: 'Google', icon: 'globe' },
  github: { label: 'GitHub', icon: 'user' },
  oidc: { label: 'OpenID Connect', icon: 'key' },
};

// Menu and field names of the provider's own console stay in English, as they appear there
const HELP = {
  google: (cb) => html`<ol class="steps small">
      <li><span>${th('Open {console} → {apis} → {credentials}.', { console: html`<strong>console.cloud.google.com</strong>`, apis: html`<strong>APIs &amp; Services</strong>`, credentials: html`<strong>Credentials</strong>` })}</span></li>
      <li><span>${th('{create} → {oauth} → type {web}.', { create: html`<strong>Create credentials</strong>`, oauth: html`<strong>OAuth client ID</strong>`, web: html`<strong>Web application</strong>` })}</span></li>
      <li><span>${th('Under {uris} add {cb}.', { uris: html`<strong>Authorized redirect URIs</strong>`, cb: html`<code>${cb}</code>` })}</span></li>
      <li><span>${t('Copy the client ID and client secret here.')}</span></li>
    </ol>`,
  github: (cb) => html`<ol class="steps small">
      <li><span>${th('On GitHub open {settings} → {dev} → {apps} → {newapp}.', { settings: html`<strong>Settings</strong>`, dev: html`<strong>Developer settings</strong>`, apps: html`<strong>OAuth Apps</strong>`, newapp: html`<strong>New OAuth App</strong>` })}</span></li>
      <li><span>${th('Set {field} to {cb}.', { field: html`<strong>Authorization callback URL</strong>`, cb: html`<code>${cb}</code>` })}</span></li>
      <li><span>${t('Create a client secret and copy both values here.')}</span></li>
    </ol>`,
  oidc: (cb) => html`<ol class="steps small">
      <li><span>${th('In Authentik, Authelia, Keycloak, Entra ID or Okta, create an {type} client (confidential, authorization code).', { type: html`<strong>OAuth2 / OpenID Connect</strong>` })}</span></li>
      <li><span>${th('Set its redirect URI to {cb} and allow the scopes {scopes}.', { cb: html`<code>${cb}</code>`, scopes: html`<code>openid email profile</code>` })}</span></li>
      <li><span>${th('Copy the client ID, client secret and issuer URL here. The issuer is the address that serves {path}.', { path: html`<code>/.well-known/openid-configuration</code>` })}</span></li>
    </ol>`,
};

export async function mountSso(box, app) {
  let data = await get('/api/sso');

  function render() {
    const cb = data.callbackUrl;
    box.innerHTML = String(html`
      <section class="card">
        <div class="card-head"><h2>${t('Sign-in providers')}</h2><span class="spacer"></span>
          ${button({ label: t('Add provider'), icon: 'plus', variant: 'primary', size: 'sm', attrs: { 'data-add': true } })}</div>
        ${data.providers.length
          ? html`<div class="list">${data.providers.map((p) => html`<div class="list-item">
              <span class="net-icon">${icon(TYPE_META[p.type]?.icon || 'key')}</span>
              <div class="grow" style="min-width:0">
                <div style="font-weight:600">${p.label} <span class="muted small">${TYPE_META[p.type]?.label}</span></div>
                <div class="meta ellipsis">${t('Allowed: {list}', { list: p.allowed.join(', ') })}</div>
              </div>
              <label class="switch" title="${p.enabled ? t('Shown on the sign-in page') : t('Hidden from the sign-in page')}"><input type="checkbox" data-toggle="${p.id}" ${p.enabled ? 'checked' : ''}><span class="track"></span><span class="sr-only">${t('Enabled')}</span></label>
              ${button({ label: t('Edit'), icon: 'edit', size: 'sm', attrs: { 'data-edit': p.id } })}
              ${button({ label: t('Remove {name}', { name: p.label }), icon: 'trash', variant: 'danger-ghost', size: 'sm', iconOnly: true, attrs: { 'data-remove': p.id } })}
            </div>`)}</div>`
          : html`<div class="empty">${icon('key')}<h3>${t('No single sign-on yet')}</h3>
              <div>${t('Let people sign in with their Google, GitHub or company account (Authentik, Authelia, Keycloak, Entra ID, Okta…) instead of the admin password.')}</div></div>`}
      </section>

      <section class="card">
        <div class="card-head"><h2>${t('Redirect URL')}</h2><span class="sub">${t('Register this at the provider')}</span></div>
        <div class="card-body stack" style="gap:14px">
          <div>${copyable(cb)}</div>
          <form class="row wrap" data-public-url novalidate style="gap:8px;align-items:flex-end">
            <div class="field grow" style="min-width:240px"><label for="pub-url">${t('Public address of this panel')} <span class="muted">${t('(optional)')}</span></label>
              <input class="input mono" id="pub-url" name="publicUrl" placeholder="${location.origin}" value="${data.publicUrl}">
              <div class="hint">${t('Only needed behind a reverse proxy that changes the address. Leave empty to use the address in the browser.')}</div></div>
            ${button({ label: t('Save'), type: 'submit' })}
          </form>
        </div>
      </section>

      <section class="card">
        <div class="card-head"><h2>${t('Accounts from single sign-on')}</h2><span class="sub">${data.users.length}</span></div>
        ${data.users.length
          ? html`<div class="list">${data.users.map((u) => html`<div class="list-item">
              <span class="avatar">${u.username.slice(0, 2).toUpperCase()}</span>
              <div class="grow"><div style="font-weight:600">${u.username}${u.id === app.user.id ? html` <span class="badge">${t('You')}</span>` : ''}</div>
                <div class="meta">${u.provider} · ${t('first signed in {date}', { date: fmtDate(u.createdAt) })}</div></div>
              ${u.id === app.user.id ? '' : button({ label: t('Remove'), variant: 'danger-ghost', size: 'sm', attrs: { 'data-remove-user': u.id } })}
            </div>`)}</div>`
          : html`<div class="card-body muted small">${t('Accounts appear here after their first sign-in. Each has full admin rights, like the admin account.')}</div>`}
      </section>`);
  }

  async function reload() {
    data = await get('/api/sso');
    render();
  }

  function openForm(p = null) {
    let type = p ? p.type : 'google';
    const m = modal({
      title: p ? t('Edit {name}', { name: p.label }) : t('Add a sign-in provider'),
      sub: t('Everyone on the allow-list gets full admin rights.'),
      wide: true,
      body: html`<form id="sso-form" class="stack" style="gap:16px" novalidate>
          <div class="form-error" hidden></div>
          ${p ? '' : html`<div class="seg" data-type role="radiogroup" aria-label="${t('Provider type')}">
              ${Object.entries(TYPE_META).map(([k, v]) => html`<button type="button" data-t="${k}" class="${k === type ? 'active' : ''}">${icon(v.icon)}${v.label}</button>`)}</div>`}
          <div data-help></div>
          <div class="form-grid">
            <div class="field"><label for="sso-label">${t('Button label')}</label>
              <input class="input" id="sso-label" name="label" maxlength="40" value="${p ? p.label : ''}" placeholder="Google">
              <div class="hint">${t('Shown as "Continue with …" on the sign-in page.')}</div></div>
            <div class="field" data-issuer-field><label for="sso-issuer">${t('Issuer URL')}</label>
              <input class="input mono" id="sso-issuer" name="issuer" value="${p ? p.issuer : ''}" placeholder="https://auth.example.com/application/o/wireguard"></div>
            <div class="field"><label for="sso-id">${t('Client ID')}</label>
              <input class="input mono" id="sso-id" name="clientId" value="${p ? p.clientId : ''}" autocomplete="off" spellcheck="false"></div>
            <div class="field"><label for="sso-secret">${t('Client secret')}</label>
              <input class="input mono" id="sso-secret" name="clientSecret" type="password" autocomplete="new-password" placeholder="${p?.hasSecret ? t('Unchanged') : ''}"></div>
            <div class="field span-2"><label for="sso-allowed">${t('Who may sign in')}</label>
              <textarea class="textarea mono" id="sso-allowed" name="allowed" rows="3" placeholder="alice@example.com, @example.com">${p ? p.allowed.join(', ') : ''}</textarea>
              <div class="hint">${th('Email addresses, or {domain} to allow everyone with an address there. Only verified addresses count.', { domain: html`<code>@domain</code>` })}</div></div>
          </div>
          <label class="switch"><input type="checkbox" name="enabled" ${!p || p.enabled ? 'checked' : ''}><span class="track"></span><span>${t('Show on the sign-in page')}</span></label>
        </form>`,
      foot: html`${button({ label: t('Cancel'), attrs: { 'data-close': true } })}${button({ label: p ? t('Save') : t('Add provider'), variant: 'primary', type: 'submit', attrs: { form: 'sso-form' } })}`,
    });
    const form = m.el.querySelector('form');
    const sync = () => {
      form.querySelector('[data-help]').innerHTML = String(HELP[type](data.callbackUrl));
      form.querySelector('[data-issuer-field]').hidden = type !== 'oidc';
      if (!p) form.label.placeholder = { google: 'Google', github: 'GitHub', oidc: t('Company account') }[type];
    };
    sync();
    const seg = form.querySelector('[data-type]');
    if (seg) {
      on(seg, 'click', '[data-t]', (e, b) => {
        type = b.dataset.t;
        for (const x of seg.querySelectorAll('[data-t]')) x.classList.toggle('active', x === b);
        sync();
      });
    }
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const d = formData(form);
      const body = { ...d, type, label: d.label || form.label.placeholder, enabled: !!d.enabled };
      if (!body.clientSecret) delete body.clientSecret;
      try {
        await busy(m.el.querySelector('[type=submit]'), () => (p ? put(`/api/sso/providers/${p.id}`, body) : post('/api/sso/providers', body)));
        m.close();
        toast(p ? t('Provider saved') : t('Provider added. Try it from a private window before signing out.'));
        reload();
      } catch (err) {
        showFormError(form, err);
      }
    });
  }

  on(box, 'click', '[data-add]', () => openForm());
  on(box, 'click', '[data-edit]', (e, b) => openForm(data.providers.find((p) => p.id === b.dataset.edit)));
  on(box, 'change', '[data-toggle]', async (e, el) => {
    try {
      await put(`/api/sso/providers/${el.dataset.toggle}`, { enabled: el.checked });
      toast(el.checked ? t('Shown on the sign-in page') : t('Hidden from the sign-in page'));
      reload();
    } catch (err) {
      toast(err.message, 'error');
      el.checked = !el.checked;
    }
  });
  on(box, 'click', '[data-remove]', async (e, b) => {
    const p = data.providers.find((x) => x.id === b.dataset.remove);
    const ok = await confirmDialog({
      title: t('Remove {name}?', { name: p.label }),
      message: t('Nobody can sign in with it any more. Accounts created through it stay listed until you remove them.'),
      confirmLabel: t('Remove provider'),
      danger: true,
    });
    if (!ok) return;
    try {
      await del(`/api/sso/providers/${p.id}`);
      reload();
    } catch (err) {
      toast(err.message, 'error');
    }
  });
  on(box, 'click', '[data-remove-user]', async (e, b) => {
    const u = data.users.find((x) => x.id === Number(b.dataset.removeUser));
    const ok = await confirmDialog({
      title: t('Remove {name}?', { name: u.username }),
      message: t('Their sessions end now. If they are still on the allow-list they can sign in again, so also edit the provider\'s allow-list.'),
      confirmLabel: t('Remove account'),
      danger: true,
    });
    if (!ok) return;
    try {
      await del(`/api/sso/users/${u.id}`);
      reload();
    } catch (err) {
      toast(err.message, 'error');
    }
  });
  on(box, 'submit', '[data-public-url]', async (e, form) => {
    e.preventDefault();
    try {
      const res = await put('/api/sso/public-url', formData(form));
      data = { ...data, ...res };
      toast(t('Saved'));
      render();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  render();
}
