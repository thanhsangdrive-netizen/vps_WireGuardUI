// Settings → Account & security: two-factor sign-in (authenticator app codes).

import { get, post } from '../api.js';
import { html, icon, button, modal, formData, showFormError, toast, copyText, passwordInput, busy, t, th } from '../ui.js';

export async function mountTwoFactor(card, app) {
  let state = await get('/api/auth/2fa').catch(() => null);

  function render() {
    if (!state || !state.available) {
      card.innerHTML = String(html`<div class="card-head"><h2>${t('Two-factor sign-in')}</h2></div>
        <div class="card-body small text-2">${t('This account signs in with single sign-on. Turn on two-factor sign-in at your identity provider.')}</div>`);
      return;
    }
    const low = state.enabled && state.recoveryCodesLeft <= 3;
    const n = state.recoveryCodesLeft;
    card.innerHTML = String(html`
      <div class="card-head"><h2>${t('Two-factor sign-in')}</h2>
        ${state.enabled ? html`<span class="badge good">${icon('check')}${t('On')}</span>` : html`<span class="badge">${t('Off')}</span>`}</div>
      <div class="card-body stack" style="gap:14px">
        <p class="text-2 small" style="max-width:620px">${state.enabled
          ? t('Signing in needs your password and a 6-digit code from your authenticator app.')
          : t('Protect the admin account with a second step: after the password, a 6-digit code from an app on your phone (Google Authenticator, Microsoft Authenticator, 1Password, Bitwarden, Aegis…).')}</p>
        ${state.enabled ? html`<div class="small ${low ? '' : 'text-2'}" ${low ? html`style="color:var(--warning-text)"` : ''}>
            ${icon(low ? 'alert' : 'key')} ${n === 1 ? t('{n} recovery code left.', { n }) : t('{n} recovery codes left.', { n })}${low ? ` ${t('Create new ones soon.')}` : ''}</div>` : ''}
        <div class="row wrap" style="gap:8px">
          ${state.enabled
            ? html`${button({ label: t('New recovery codes'), icon: 'refresh', attrs: { 'data-2fa': 'codes' } })}
                ${button({ label: t('Turn off'), variant: 'danger-ghost', attrs: { 'data-2fa': 'off' } })}`
            : button({ label: t('Turn on two-factor sign-in'), icon: 'shield', variant: 'primary', attrs: { 'data-2fa': 'on' } })}
        </div>
      </div>`);
    card.querySelector('[data-2fa="on"]')?.addEventListener('click', setup);
    card.querySelector('[data-2fa="off"]')?.addEventListener('click', turnOff);
    card.querySelector('[data-2fa="codes"]')?.addEventListener('click', newCodes);
  }

  async function refresh() {
    state = await get('/api/auth/2fa');
    render();
  }

  // ------------------------------------------------------------ turn on
  function setup() {
    const m = modal({
      title: t('Turn on two-factor sign-in'),
      sub: t('Step 1 of 3: confirm it is you.'),
      body: html`<form id="tf-pw" class="stack" style="gap:14px" novalidate>
          <div class="form-error" hidden></div>
          <div class="field"><label for="tf-pass">${t('Your password')}</label>${passwordInput('id="tf-pass" name="password" autocomplete="current-password" autofocus')}</div>
        </form>`,
      foot: html`${button({ label: t('Cancel'), attrs: { 'data-close': true } })}${button({ label: t('Continue'), variant: 'primary', type: 'submit', attrs: { form: 'tf-pw' } })}`,
    });
    const form = m.el.querySelector('form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await busy(m.el.querySelector('[type=submit]'), () => post('/api/auth/2fa/setup', formData(form)));
        m.close();
        scan(res);
      } catch (err) {
        showFormError(form, err);
      }
    });
  }

  function scan({ secret, uri, qr }) {
    const grouped = secret.match(/.{1,4}/g).join(' ');
    const m = modal({
      title: t('Turn on two-factor sign-in'),
      sub: t('Step 2 of 3: add WireGuard UI to your authenticator app.'),
      wide: true,
      body: html`<form id="tf-scan" class="connect-layout" novalidate>
          <div class="stack" style="gap:10px">
            <div class="qr-box"><img src="${qr}" alt="${t('QR code for your authenticator app')}"></div>
          </div>
          <div class="stack" style="gap:16px">
            <ol class="steps">
              <li><span>${th('Open your authenticator app and choose {add} → {scan}.', { add: html`<strong>${t('Add account')}</strong>`, scan: html`<strong>${t('Scan a QR code')}</strong>` })}</span></li>
              <li><span>${t("Can't scan? Enter this key by hand:")}<br><code class="otp-secret">${grouped}</code>
                ${button({ label: t('Copy'), icon: 'copy', variant: 'ghost', size: 'sm', attrs: { 'data-copy-secret': true } })}</span></li>
              <li><span>${t('Type the 6-digit code the app shows.')}</span></li>
            </ol>
            <div class="form-error" hidden></div>
            <div class="field"><label for="tf-code">${t('Code')}</label>
              <input class="input mono otp-input" id="tf-code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="123456" autofocus></div>
            <a class="small" href="${uri}">${t('Open in an authenticator app on this device')}</a>
          </div>
        </form>`,
      foot: html`${button({ label: t('Cancel'), attrs: { 'data-close': true } })}${button({ label: t('Verify and turn on'), variant: 'primary', type: 'submit', attrs: { form: 'tf-scan' } })}`,
    });
    const form = m.el.querySelector('form');
    m.el.querySelector('[data-copy-secret]').addEventListener('click', () => copyText(secret, t('Key copied')));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await busy(m.el.querySelector('[type=submit]'), () => post('/api/auth/2fa/enable', formData(form)));
        m.close();
        await refresh();
        app.user.twoFactor = true;
        showCodes(res.recoveryCodes, { first: true });
      } catch (err) {
        showFormError(form, err);
        form.code.select();
      }
    });
  }

  // ------------------------------------------------------------ recovery codes
  function showCodes(codes, { first = false } = {}) {
    const text = `${t('WireGuard UI recovery codes ({host})', { host: location.host })}\n${t('Each code works once.')}\n\n${codes.join('\n')}\n`;
    const m = modal({
      title: first ? t('Two-factor sign-in is on') : t('New recovery codes'),
      sub: first ? t('Step 3 of 3: save your recovery codes.') : t('Your old recovery codes no longer work.'),
      body: html`<div class="stack" style="gap:14px">
          <p class="text-2 small">${t('If you lose your phone, each of these codes lets you sign in once instead of the app code. Keep them somewhere safe, like a password manager. They are shown only now.')}</p>
          <div class="recovery-codes mono">${codes.map((c) => html`<span>${c}</span>`)}</div>
          <div class="row wrap" style="gap:8px">
            ${button({ label: t('Copy'), icon: 'copy', attrs: { 'data-rc-copy': true } })}
            ${button({ label: t('Download .txt'), icon: 'download', attrs: { 'data-rc-download': true } })}
          </div>
        </div>`,
      foot: button({ label: t('I saved them'), variant: 'primary', attrs: { 'data-close': true } }),
    });
    m.el.querySelector('[data-rc-copy]').addEventListener('click', () => copyText(text, t('Recovery codes copied')));
    m.el.querySelector('[data-rc-download]').addEventListener('click', () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
      a.download = 'wireguard-ui-recovery-codes.txt';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
  }

  function newCodes() {
    const m = modal({
      title: t('Create new recovery codes?'),
      sub: t('The current codes stop working.'),
      body: html`<form id="tf-new" class="stack" style="gap:14px" novalidate>
          <div class="form-error" hidden></div>
          <div class="field"><label for="tf-new-code">${t('Code from your authenticator app')}</label>
            <input class="input mono otp-input" id="tf-new-code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="123456" autofocus></div>
        </form>`,
      foot: html`${button({ label: t('Cancel'), attrs: { 'data-close': true } })}${button({ label: t('Create codes'), variant: 'primary', type: 'submit', attrs: { form: 'tf-new' } })}`,
    });
    const form = m.el.querySelector('form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await busy(m.el.querySelector('[type=submit]'), () => post('/api/auth/2fa/recovery-codes', formData(form)));
        m.close();
        await refresh();
        showCodes(res.recoveryCodes);
      } catch (err) {
        showFormError(form, err);
      }
    });
  }

  // ------------------------------------------------------------ turn off
  function turnOff() {
    const m = modal({
      title: t('Turn off two-factor sign-in?'),
      sub: t('Signing in will need only the password again.'),
      body: html`<form id="tf-off" class="stack" style="gap:14px" novalidate>
          <div class="form-error" hidden></div>
          <div class="field"><label for="tf-off-pass">${t('Password')}</label>${passwordInput('id="tf-off-pass" name="password" autocomplete="current-password" autofocus')}</div>
          <div class="field"><label for="tf-off-code">${t('App code or recovery code')}</label>
            <input class="input mono" id="tf-off-code" name="code" autocomplete="one-time-code" placeholder="123456"></div>
        </form>`,
      foot: html`${button({ label: t('Cancel'), attrs: { 'data-close': true } })}${button({ label: t('Turn off'), variant: 'danger', type: 'submit', attrs: { form: 'tf-off' } })}`,
    });
    const form = m.el.querySelector('form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        state = await busy(m.el.querySelector('[type=submit]'), () => post('/api/auth/2fa/disable', formData(form)));
        m.close();
        app.user.twoFactor = false;
        render();
        toast(t('Two-factor sign-in turned off'));
      } catch (err) {
        showFormError(form, err);
      }
    });
  }

  render();
}
