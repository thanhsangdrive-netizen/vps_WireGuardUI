import { get, post } from '../api.js';
import {
  html, icon, button, toast, toastResult, confirmDialog, formData, showFormError, fmtDuration,
  passwordInput, busy, timeAgo, fmtDateTime, t, th, tServer,
} from '../ui.js';
import { invalidateInterfaces } from './client-actions.js';
import { mountTwoFactor } from './two-factor.js';
import { mountSso } from './sso-settings.js';
import { mountMetrics } from './metrics-settings.js';

// Networks (WireGuard interfaces) have their own page: #/networks
const SECTIONS = [
  { key: 'account', label: t('Account & security'), icon: 'lock', desc: t('Your admin password and sessions.') },
  { key: 'sso', label: t('Single sign-on'), icon: 'key', desc: t('Sign in with Google, GitHub or your company account.') },
  { key: 'backup', label: t('Backup & restore'), icon: 'database', desc: t('Download everything as one file, or restore from one.') },
  { key: 'metrics', label: t('Metrics'), icon: 'gauge', desc: t('Prometheus and JSON endpoints for monitoring.') },
  { key: 'updates', label: t('Updates'), icon: 'refresh', desc: t('Keep WireGuard up to date: versions, new releases and restarts.') },
  { key: 'about', label: t('About'), icon: 'info', desc: t('Version and system information.') },
];

// How to update by hand, per package manager
const PM_TOOLS_CMD = {
  apt: 'sudo apt update && sudo apt install --only-upgrade wireguard-tools',
  dnf: 'sudo dnf upgrade wireguard-tools',
  yum: 'sudo yum update wireguard-tools',
  zypper: 'sudo zypper update wireguard-tools',
  pacman: 'sudo pacman -Syu',
  apk: 'apk upgrade wireguard-tools',
};
const PM_SYSTEM_CMD = {
  apt: 'sudo apt update && sudo apt upgrade',
  dnf: 'sudo dnf upgrade',
  yum: 'sudo yum update',
  zypper: 'sudo zypper update',
  pacman: 'sudo pacman -Syu',
  apk: 'apk upgrade',
};

export async function mount({ root, setHeader, app, query }) {
  const section = SECTIONS.find((x) => x.key === query.section) || SECTIONS[0];
  setHeader({ title: t('Settings'), description: section.desc });

  const updatesFlag = () => {
    // On the Updates page its own (fresher) data wins over the 15-second status poll
    const u = upd ? { available: !!upd.lastCheck?.available, rebootRequired: !!upd.versions?.reboot?.required } : (app.status?.updates || {});
    return u.available ? t('Update available') : u.rebootRequired ? t('Restart required') : '';
  };
  const sectionNav = () => html`<nav class="section-nav" aria-label="${t('Settings sections')}">${SECTIONS.map((x) => html`
    <a href="#/settings?section=${x.key}" class="${x.key === section.key ? 'active' : ''}" ${x.key === section.key ? html`aria-current="page"` : ''}>${icon(x.icon)}${x.label}${x.key === 'updates' && updatesFlag()
      ? html`<span class="nav-dot" title="${updatesFlag()}"><span class="sr-only">${updatesFlag()}</span></span>` : ''}</a>`)}</nav>`;

  // ------------------------------------------------------------ updates
  let upd = null; // GET /api/system/updates payload
  let checkingNow = false;
  let pollTimer = null;
  let stopped = false;

  function updateBadge() {
    const lc = upd.lastCheck;
    if (upd.job?.running) return html`<span class="badge accent">${t('Updating…')}</span>`;
    if (checkingNow || upd.checking) return html`<span class="badge">${t('Checking…')}</span>`;
    if (!lc) return html`<span class="badge">${t('Not checked yet')}</span>`;
    if (lc.error) return html`<span class="badge critical">${t('Check failed')}</span>`;
    if (lc.available) return html`<span class="badge warning">${t('Update available')}</span>`;
    return html`<span class="badge good">${icon('check')}${t('Up to date')}</span>`;
  }

  function jobHtml() {
    const job = upd.job;
    if (!job) return '';
    const head = job.running
      ? html`<span class="job-spinner" aria-hidden="true"></span><strong>${t('Updating wireguard-tools…')}</strong>`
      : job.ok
        ? html`<span class="status online"><span class="dot online"></span><strong>${t('Update finished')}</strong></span>`
        : html`<span class="status critical"><span class="dot critical"></span><strong>${t('Update failed')}</strong></span>`;
    return html`<div class="job-head">${head}<span class="muted small">${fmtDateTime(job.startedAt)}${job.actor ? ` · ${t('by {name}', { name: job.actor })}` : ''}</span></div>
      <pre class="job-log" tabindex="0" aria-label="${t('Update log')}" aria-live="polite">${job.log.join('\n')}</pre>`;
  }

  function updatesBody() {
    if (!upd) {
      return html`<section class="card"><div class="card-body muted">${t('Loading versions…')}</div></section>`;
    }
    const v = upd.versions;
    const lc = upd.lastCheck;
    const running = !!upd.job?.running;
    const avail = lc?.available;
    const pm = upd.packageManager;
    const installed = v.package || v.tools || t('unknown');
    const checked = lc
      ? (lc.refreshed ? t('Last checked {time}.', { time: timeAgo(lc.at) }) : t('Last checked {time} (daily check).', { time: timeAgo(lc.at) }))
      : t('Checked automatically once a day.');
    let manual = '';
    if (!upd.supportsUpgrade) {
      const toolsCmd = html`<code>${PM_TOOLS_CMD[pm] || t('your package manager')}</code>`;
      manual = upd.container
        ? html`<div class="banner info">${icon('info')}<div class="grow">${th('WireGuard UI runs in a container. Update by pulling the new image: {cmd}', { cmd: html`<code>docker compose pull && docker compose up -d</code>` })}</div></div>`
        : html`<div class="banner info">${icon('info')}<div class="grow">${pm === 'pacman'
          ? th('Arch updates the whole system at once (partial upgrades break things). Run {cmd} on the server.', { cmd: toolsCmd })
          : th('Updating from the web is not supported on this system. Run {cmd} on the server.', { cmd: toolsCmd })}</div></div>`;
    }
    const reboot = v.reboot?.required
      ? html`<div class="banner warning">${icon('alert')}<div class="grow"><strong>${t('Restart the server to finish installing updates.')}</strong>
          ${th('Updates that need a restart (often a new kernel, which carries WireGuard) are installed but not running yet. Restart at a quiet time with {cmd}. Devices reconnect on their own.', { cmd: html`<code>sudo reboot</code>` })}${v.reboot.packages.length ? html`<div class="muted small" style="margin-top:4px">${t('Waiting: {list}', { list: v.reboot.packages.join(', ') })}</div>` : ''}</div></div>`
      : '';
    const strong = (s) => html`<strong style="color:var(--text)">${s}</strong>`;
    const wgCode = html`<code>wg</code>`;
    const wgQuickCode = html`<code>wg-quick</code>`;
    return html`${reboot}
      <section class="card">
        <div class="card-head"><h2>${t('WireGuard tools')}</h2><span data-upd-badge>${updateBadge()}</span></div>
        <div class="card-body stack" style="gap:16px">
          <div class="update-versions">
            <div><div class="muted small">${t('Installed')}</div><div class="update-ver mono">${installed}</div></div>
            ${avail ? html`<span class="update-arrow" aria-hidden="true">${icon('chevronRight')}</span>
              <div><div class="muted small">${t('Available')}</div><div class="update-ver mono">${avail}</div></div>` : ''}
          </div>
          ${lc?.error ? html`<div class="small" style="color:var(--critical-text)">${t('Could not check: {error}', { error: tServer(lc.error) })}</div>` : ''}
          <div class="row wrap" style="gap:8px;align-items:center">
            ${avail && upd.supportsUpgrade ? button({ label: t('Update now'), icon: 'download', variant: 'primary', attrs: { 'data-upgrade': true, disabled: running } }) : ''}
            ${button({ label: t('Check now'), icon: 'refresh', attrs: { 'data-check': true, disabled: running || checkingNow, 'aria-busy': checkingNow ? 'true' : false } })}
            <span class="muted small">${checked}</span>
          </div>
          ${manual}
          <p class="small text-2">${th('Updating {wg} and {wgquick} does not interrupt the VPN: the tunnels run in the Linux kernel.', { wg: wgCode, wgquick: wgQuickCode })}</p>
          <div class="job" data-job ${upd.job ? '' : 'hidden'}>${jobHtml()}</div>
        </div>
      </section>
      <section class="card">
        <div class="card-head"><h2>${t('Versions')}</h2></div>
        <div class="card-body"><dl class="kv">
          <dt>wireguard-tools</dt><dd><span class="mono">${v.tools || t('Unknown')}</span><span class="muted small">wg, wg-quick</span></dd>
          <dt>${t('Package')}</dt><dd><span class="mono">${v.package || t('Unknown')}</span>${pm ? html`<span class="muted small">${t('via {pm}', { pm })}</span>` : ''}</dd>
          <dt>${t('Linux kernel')}</dt><dd class="mono">${v.kernel}</dd>
          <dt>${t('WireGuard module')}</dt><dd>${tServer(v.module)}</dd>
          <dt>WireGuard UI</dt><dd>v${v.app}</dd>
          <dt>Node.js</dt><dd>${v.node}</dd>
        </dl></div>
      </section>
      <section class="card">
        <div class="card-head"><h2>${t('How WireGuard is updated')}</h2></div>
        <div class="card-body stack small text-2" style="gap:12px">
          <div>${th('{tools} ({wg}, {wgquick}): updated here, or by your system updates. No downtime.', { tools: strong(t('Tools')), wg: wgCode, wgquick: wgQuickCode })}</div>
          <div>${upd.container
            ? th('{module}: the part that carries the traffic. It ships with the Linux kernel (5.6 and newer), so it is updated with the system of the host and takes effect after a restart.', { module: strong(t('Kernel module')) })
            : th('{module}: the part that carries the traffic. It ships with the Linux kernel (5.6 and newer), so it is updated with the system ({cmd}) and takes effect after a restart.', { module: strong(t('Kernel module')), cmd: html`<code>${PM_SYSTEM_CMD[pm] || t('your package manager')}</code>` })}</div>
          <div>${th('{app}: re-run the installer, {cmd}. It keeps your data and settings, and updates wireguard-tools too.', { app: strong('WireGuard UI'), cmd: html`<code>sudo bash install.sh</code>` })}</div>
        </div>
      </section>`;
  }

  // On phones the section nav scrolls sideways: keep the current section in view
  function revealSection() {
    const nav = root.querySelector('.section-nav');
    const a = nav?.querySelector('a.active');
    if (!nav || !a || nav.scrollWidth <= nav.clientWidth) return;
    const r = a.getBoundingClientRect();
    const n = nav.getBoundingClientRect();
    nav.scrollLeft += (r.left + r.width / 2) - (n.left + n.width / 2);
  }

  function renderUpdates() {
    root.innerHTML = String(html`<div class="settings-shell">${sectionNav()}<div class="stack" style="gap:16px;min-width:0">${updatesBody()}</div></div>`);
    revealSection();
    const logEl = root.querySelector('.job-log');
    if (logEl) logEl.scrollTop = logEl.scrollHeight;
    root.querySelector('[data-check]')?.addEventListener('click', checkNow);
    root.querySelector('[data-upgrade]')?.addEventListener('click', upgradeNow);
  }

  async function loadUpdates() {
    try {
      upd = await get('/api/system/updates');
    } catch (err) {
      toast(err.message, 'error');
      return;
    }
    if (stopped) return;
    renderUpdates();
    if (upd.job?.running) pollJob();
    const s = app.status?.updates;
    if (s && (s.available !== !!upd.lastCheck?.available || s.rebootRequired !== !!upd.versions?.reboot?.required)) app.refreshStatus();
  }

  async function checkNow() {
    checkingNow = true;
    renderUpdates();
    try {
      upd = await post('/api/system/updates/check');
      const lc = upd.lastCheck;
      if (lc?.error) toast(t('Could not check for updates: {error}', { error: tServer(lc.error) }), 'error');
      else toast(lc?.available ? t('WireGuard tools {version} is available', { version: lc.available }) : t('WireGuard is up to date'));
    } catch (err) {
      toast(err.message, 'error');
    }
    checkingNow = false;
    if (stopped) return;
    await app.refreshStatus();
    renderUpdates();
  }

  async function upgradeNow() {
    const avail = upd.lastCheck?.available;
    const ok = await confirmDialog({
      title: t('Update wireguard-tools to {version}?', { version: avail }),
      message: t('The server runs its package manager ({pm}) to install the new version. Connected devices stay connected. This usually takes under a minute.', { pm: upd.packageManager }),
      confirmLabel: t('Update now'),
    });
    if (!ok) return;
    try {
      const st = await post('/api/system/updates/upgrade');
      upd = { ...upd, ...st };
    } catch (err) {
      toast(err.message, 'error');
      return;
    }
    renderUpdates();
    pollJob();
  }

  function pollJob() {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(async () => {
      if (stopped) return;
      try {
        const st = await get('/api/system/updates/job');
        upd = { ...upd, ...st };
      } catch { /* try again */ }
      if (stopped) return;
      if (upd.job?.running) {
        const box = root.querySelector('[data-job]');
        const logEl = box?.querySelector('.job-log');
        const atBottom = !logEl || logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 24;
        if (box) {
          box.hidden = false;
          box.innerHTML = String(jobHtml());
          const fresh = box.querySelector('.job-log');
          if (atBottom) fresh.scrollTop = fresh.scrollHeight;
        }
        pollJob();
        return;
      }
      // Finished: reload versions and the sidebar dot
      toast(upd.job?.ok ? t('WireGuard tools updated') : t('The update did not complete. See the log'), upd.job?.ok ? 'success' : 'error');
      await app.refreshStatus();
      await loadUpdates();
    }, 1000);
  }

  function renderOther() {
    const st = app.status;
    let body = '';
    if (section.key === 'account') {
      body = html`${app.user.sso ? html`<section class="card"><div class="card-head"><h2>${t('Account')}</h2><span class="sub">${t('Signed in as {name}', { name: app.user.username })}</span></div>
          <div class="card-body small text-2">${t('This account signs in with single sign-on, so it has no password here.')}</div></section>` : html`<section class="card">
          <div class="card-head"><h2>${t('Admin password')}</h2><span class="sub">${t('Signed in as {name}', { name: app.user.username })}</span></div>
          <form class="card-body stack" style="gap:14px;max-width:460px" data-pw novalidate>
            <div class="form-error" hidden></div>
            <div class="field"><label for="pw-cur">${t('Current password')}</label>${passwordInput('id="pw-cur" name="current" autocomplete="current-password"')}</div>
            <div class="field"><label for="pw-new">${t('New password')}</label>${passwordInput('id="pw-new" name="password" autocomplete="new-password" minlength="8"')}
              <div class="hint">${t('At least 8 characters. A passphrase of 3 or 4 words is easiest. All other sessions are signed out.')}</div></div>
            <div>${button({ label: t('Change password'), icon: 'lock', variant: 'primary', type: 'submit' })}</div>
          </form>
        </section>`}
        <section class="card" data-two-factor><div class="card-head"><h2>${t('Two-factor sign-in')}</h2></div><div class="card-body muted small">${t('Loading…')}</div></section>
        <section class="card"><div class="card-head"><h2>${t('Good practice')}</h2></div>
          <div class="card-body stack small text-2" style="gap:8px">
            <div>${icon('check')} ${t('Turn on two-factor sign-in, so a leaked password alone is not enough.')}</div>
            <div>${icon('check')} ${th('Serve the panel over HTTPS ({cmd}) or keep it behind a firewall.', { cmd: html`<code>install.sh --domain vpn.example.com</code>` })}</div>
            <div>${icon('check')} ${t('Whoever signs in here controls the server. Share the password with nobody.')}</div>
            <div>${icon('check')} ${th('Forgot it? Run {cmd} on the server.', { cmd: html`<code>sudo bash install.sh --reset-password</code>` })}</div>
          </div></section>`;
    } else if (section.key === 'sso') {
      body = html`<div class="stack" style="gap:16px" data-sso><section class="card"><div class="card-body muted small">${t('Loading…')}</div></section></div>`;
    } else if (section.key === 'metrics') {
      body = html`<div class="stack" style="gap:16px" data-metrics><section class="card"><div class="card-body muted small">${t('Loading…')}</div></section></div>`;
    } else if (section.key === 'backup') {
      body = html`<section class="card">
          <div class="card-head"><h2>${t('Backup')}</h2></div>
          <div class="card-body stack" style="gap:12px">
            <p class="text-2">${t('One JSON file with every interface, group, client and key. Keep it somewhere safe: it contains private keys.')}</p>
            <div>${button({ label: t('Download backup'), icon: 'download', variant: 'primary', href: '/api/backup', attrs: { download: true } })}</div>
          </div></section>
        <section class="card danger-zone">
          <div class="card-head"><h2>${t('Restore')}</h2><span class="sub">${t('Replaces the current setup')}</span></div>
          <div class="card-body stack" style="gap:12px">
            <p class="text-2">${t('Networks, groups, clients and server keys are replaced by the ones in the file. Traffic history is kept.')}</p>
            <div>${button({ label: t('Choose backup file…'), icon: 'upload', variant: 'danger', attrs: { 'data-restore-pick': true } })}<input type="file" accept="application/json,.json" data-restore hidden></div>
          </div></section>
        <section class="card">
          <div class="card-head"><h2>${t('Coming from another WireGuard setup?')}</h2></div>
          <div class="card-body text-2">${th('Import an existing {file} under {link}. Devices keep working without changes.', { file: html`<code>wg0.conf</code>`, link: html`<a href="#/networks?import=1">${t('Networks → Import config')}</a>` })}</div>
        </section>`;
    } else {
      body = html`<section class="card"><div class="card-body stack" style="gap:16px">
          <div class="row" style="gap:14px"><img src="/logo.svg" alt="" width="48" height="48" style="border-radius:12px">
            <div><h2 style="font-size:17px">WireGuard UI</h2><div class="muted">${t('Version {version}', { version: st.version })}</div></div></div>
          <dl class="kv">
            <dt>${t('Host')}</dt><dd>${st.system.hostname}</dd>
            <dt>${t('Operating system')}</dt><dd>${st.system.platform}</dd>
            <dt>Node.js</dt><dd>${st.system.node}</dd>
            <dt>${t('App uptime')}</dt><dd>${fmtDuration(st.system.appUptime * 1000)}</dd>
            <dt>${t('Mode')}</dt><dd>${st.mock ? t('Simulated (demo)') : t('Real system')}</dd>
            <dt>${t('Networks')}</dt><dd>${st.interfaces.map((i, n) => html`${n ? ', ' : ''}<a href="#/networks/${i.id}">${i.name}</a>`)}</dd>
          </dl></div></section>`;
    }
    root.innerHTML = String(html`<div class="settings-shell">${sectionNav()}<div class="stack" style="gap:16px;min-width:0">${body}</div></div>`);
    revealSection();
    bindOther();
  }

  function bindOther() {
    const tf = root.querySelector('[data-two-factor]');
    if (tf) mountTwoFactor(tf, app);
    const metricsBox = root.querySelector('[data-metrics]');
    if (metricsBox) mountMetrics(metricsBox).catch((err) => toast(err.message, 'error'));
    const ssoBox = root.querySelector('[data-sso]');
    if (ssoBox) mountSso(ssoBox, app).catch((err) => toast(err.message, 'error'));
    const pw = root.querySelector('[data-pw]');
    pw?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await busy(pw.querySelector('[type=submit]'), () => post('/api/auth/password', formData(pw)));
        pw.reset();
        showFormError(pw, null);
        app.initialPassword = false;
        await app.refreshStatus();
        toast(t('Password changed. Other sessions were signed out'));
      } catch (err) {
        showFormError(pw, err);
      }
    });
    // The visible button opens the hidden file picker
    root.querySelector('[data-restore-pick]')?.addEventListener('click', () => root.querySelector('[data-restore]').click());
    root.querySelector('[data-restore]')?.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      let data;
      try {
        data = JSON.parse(await file.text());
      } catch {
        return toast(t('That file is not valid JSON'), 'error');
      }
      const count = Array.isArray(data.interfaces)
        ? data.interfaces.reduce((a, i) => a + (i.clients?.length || 0), 0)
        : data.clients?.length ?? 0;
      // Backups can carry shell hooks that run as root: make them visible before restoring
      const settingsList = Array.isArray(data.interfaces) ? data.interfaces.map((i) => i.settings || {}) : [data.settings || {}];
      const hooks = settingsList.flatMap((st) => ['preUp', 'postUp', 'preDown', 'postDown']
        .filter((k) => String(st[k] || '').trim())
        .map((k) => `${k}: ${String(st[k]).slice(0, 300)}`));
      const ok = await confirmDialog({
        title: t('Restore this backup?'),
        message: `${t('All current interfaces, groups, clients and server keys are replaced with the {count} clients from "{file}". Traffic history is kept. This cannot be undone.', { count, file: file.name })}${hooks.length
          ? `\n\n${t('This backup contains commands that will run as root on this server:')}\n${hooks.join('\n')}\n\n${t('Only restore backups you made yourself.')}`
          : ''}`,
        confirmLabel: t('Restore backup'),
        danger: true,
        typeToConfirm: 'restore',
      });
      if (!ok) return;
      try {
        const res = await post('/api/restore', data);
        toastResult(res, res.interfaces === 1
          ? t('Restored {clients} clients on {n} interface', { clients: res.clients, n: res.interfaces })
          : t('Restored {clients} clients on {n} interfaces', { clients: res.clients, n: res.interfaces }));
        invalidateInterfaces();
        await app.refreshStatus();
        app.changed();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  function render() {
    if (section.key === 'updates') return renderUpdates();
    return renderOther();
  }

  render();
  if (section.key === 'updates') {
    if (query.check === '1') {
      history.replaceState(null, '', '#/settings?section=updates');
      loadUpdates().then(() => { if (!stopped && upd) checkNow(); });
    } else {
      loadUpdates();
    }
  }
  return () => {
    app.isDirty = null;
    stopped = true;
    clearTimeout(pollTimer);
  };
}
