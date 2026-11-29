import { get, post } from '../api.js';
import { html, icon, button, passwordInput, busy, t, th, tServer, lang, LANGS, setLang } from '../ui.js';

const PROVIDER_ICONS = { google: 'globe', github: 'user', oidc: 'key' };

export function mount({ root, demo, onSuccess }) {
  let ticket = null;
  let useRecovery = false;

  function brand(sub) {
    return html`<div class="brand">
      <img class="brand-logo" src="/logo.svg" alt="" width="52" height="52" style="width:52px;height:52px;border-radius:14px">
      <div><h1 id="login-title" style="font-size:20px">WireGuard UI</h1><div class="muted small">${sub}</div></div>
    </div>`;
  }

  // Language choice under the form: the current language is plain text, the others are buttons
  function langSwitch() {
    return html`<div class="muted small" style="text-align:center" role="group" aria-label="${t('Language')}">${LANGS.map((l, i) => html`${i ? ' · ' : ''}${l.key === lang
      ? html`<span lang="${l.key}" aria-current="true" class="lang-current">${l.label}</span>`
      : html`<button type="button" class="lang-link" lang="${l.key}" data-lang="${l.key}">${l.label}</button>`}`)}</div>`;
  }

  function bindLang(form) {
    for (const b of form.querySelectorAll('[data-lang]')) b.addEventListener('click', () => setLang(b.dataset.lang));
  }

  function showError(form, message) {
    const err = form.querySelector('.form-error');
    err.textContent = message;
    err.hidden = !message;
  }

  // ------------------------------------------------------------ step 1
  function passwordStep(message = '') {
    ticket = null;
    root.innerHTML = String(html`
      <div class="login-page">
        <form class="card login-card" novalidate aria-labelledby="login-title">
          ${brand(t('Sign in to manage your VPN server'))}
          <div class="form-error" role="alert" hidden></div>
          <div class="field"><label for="u">${t('Username')}</label><input class="input" id="u" name="username" autocomplete="username" value="${demo ? 'admin' : ''}" required></div>
          <div class="field"><label for="p">${t('Password')}</label>
            ${passwordInput(`id="p" name="password" autocomplete="current-password" value="${demo ? 'admin' : ''}" required`)}
            <div class="caps-hint" data-caps hidden>${icon('alert')}${t('Caps Lock is on')}</div></div>
          ${button({ label: t('Sign in'), variant: 'primary', block: true, type: 'submit' })}
          <div class="sso-list" data-sso hidden></div>
          ${demo
            ? html`<div class="muted small" style="text-align:center">${th('Demo login: {user} / {password}', { user: html`<code>admin</code>`, password: html`<code>admin</code>` })}</div>`
            : html`<div class="muted small" style="text-align:center">${th('Forgot it? Run {command} on the server.', { command: html`<code>sudo bash install.sh --reset-password</code>` })}</div>`}
          ${langSwitch()}
        </form>
      </div>`);
    const form = root.querySelector('form');
    const caps = form.querySelector('[data-caps]');
    form.querySelector(demo ? 'button[type=submit]' : '#u').focus();
    bindLang(form);
    if (message) showError(form, message);
    form.password.addEventListener('keyup', (e) => { caps.hidden = !e.getModifierState?.('CapsLock'); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      showError(form, '');
      if (!form.username.value.trim() || !form.password.value) {
        showError(form, t('Enter your username and password.'));
        return;
      }
      try {
        const res = await busy(form.querySelector('button[type=submit]'), () => post('/api/auth/login', {
          username: form.username.value,
          password: form.password.value,
        }));
        if (res.twoFactor) {
          ticket = res.ticket;
          codeStep();
        } else {
          onSuccess(res.user);
        }
      } catch (ex) {
        showError(form, ex.message);
        form.password.select();
      }
    });
    loadSso(form);
  }

  async function loadSso(form) {
    const providers = await get('/api/auth/sso').catch(() => []);
    const box = form.querySelector('[data-sso]');
    if (!providers.length || !box) return;
    box.hidden = false;
    box.innerHTML = String(html`<div class="sso-divider"><span>${t('or')}</span></div>
      ${providers.map((p) => button({ label: t('Continue with {provider}', { provider: p.label }), icon: PROVIDER_ICONS[p.type] || 'key', block: true, href: `/api/auth/sso/${p.id}/start` }))}`);
  }

  // ------------------------------------------------------------ step 2
  function codeStep() {
    root.innerHTML = String(html`
      <div class="login-page">
        <form class="card login-card" novalidate aria-labelledby="login-title">
          ${brand(t('Two-factor sign-in'))}
          <div class="form-error" role="alert" hidden></div>
          ${useRecovery
            ? html`<div class="field"><label for="code">${t('Recovery code')}</label>
                <input class="input mono" id="code" name="code" autocomplete="off" spellcheck="false" placeholder="xxxx-xxxx" required>
                <div class="hint">${t('One of the codes you saved when you turned on two-factor sign-in. Each code works once.')}</div></div>`
            : html`<div class="field"><label for="code">${t('Code from your authenticator app')}</label>
                <input class="input mono otp-input" id="code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]*" maxlength="7" placeholder="123456" required>
                <div class="hint">${t('Open Google Authenticator, Microsoft Authenticator, 1Password or a similar app and enter the 6-digit code for WireGuard UI.')}</div></div>`}
          ${button({ label: t('Verify'), variant: 'primary', block: true, type: 'submit' })}
          <div class="row" style="justify-content:space-between;gap:8px">
            ${button({ label: t('Back'), icon: 'chevronLeft', variant: 'ghost', size: 'sm', attrs: { 'data-back': true } })}
            ${button({ label: useRecovery ? t('Use the app code') : t('Use a recovery code'), variant: 'ghost', size: 'sm', attrs: { 'data-toggle': true } })}
          </div>
          ${langSwitch()}
        </form>
      </div>`);
    const form = root.querySelector('form');
    form.code.focus();
    bindLang(form);
    form.querySelector('[data-back]').addEventListener('click', () => passwordStep());
    form.querySelector('[data-toggle]').addEventListener('click', () => { useRecovery = !useRecovery; codeStep(); });
    // Submit as soon as 6 digits are typed or pasted
    if (!useRecovery) {
      form.code.addEventListener('input', () => {
        if (/^\d{6}$/.test(form.code.value.replace(/\s/g, ''))) form.requestSubmit();
      });
    }
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      showError(form, '');
      if (!form.code.value.trim()) return showError(form, useRecovery ? t('Enter a recovery code.') : t('Enter the 6-digit code.'));
      try {
        const res = await busy(form.querySelector('button[type=submit]'), () => post('/api/auth/login/2fa', { ticket, code: form.code.value }));
        onSuccess(res.user);
      } catch (ex) {
        if (ex.data?.restart) return passwordStep(ex.message);
        showError(form, ex.message);
        form.code.select();
      }
    });
  }

  // Coming back from a single sign-on provider with an error
  const ssoError = new URLSearchParams(location.search).get('sso_error');
  if (ssoError) history.replaceState(null, '', location.pathname + location.hash);
  passwordStep(ssoError ? tServer(ssoError) : '');
}
