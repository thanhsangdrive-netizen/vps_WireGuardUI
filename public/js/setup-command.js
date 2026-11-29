// The one-line setup command for computers: steps + command box.
// Used by the admin's Connect dialog and by the public share page.

import { html, icon, button, t, th } from './ui.js';

export const COMPUTER_OS = ['windows', 'macos', 'linux'];

/** The computer system this browser runs on ('windows' | 'macos' | 'linux'), or null for phones and tablets. */
export function detectComputerOs(ua = navigator.userAgent) {
  if (/Android|iPhone|iPad|iPod/i.test(ua)) return null;
  if (/Windows/i.test(ua)) return 'windows';
  // iPadOS asks for desktop pages as "Macintosh" but has a touch screen
  if (/Macintosh|Mac OS X/i.test(ua)) return navigator.maxTouchPoints > 1 ? null : 'macos';
  if (/Linux|X11|CrOS/i.test(ua)) return 'linux';
  return null;
}

function steps(os) {
  if (os === 'windows') {
    return html`<li><span>${th('Open the Start menu, type {app}, right-click it and choose {run}.', { app: html`<strong>PowerShell</strong>`, run: html`<strong>${t('Run as administrator')}</strong>` })}</span></li>
      <li><span>${th('Paste the command and press {enter}. It connects in about a minute.', { enter: html`<strong>Enter</strong>` })}</span></li>`;
  }
  if (os === 'macos') {
    return html`<li><span>${th('Open {app}: press {keys}, type Terminal and press Enter.', { app: html`<strong>Terminal</strong>`, keys: html`<kbd>⌘</kbd> <kbd>Space</kbd>` })}</span></li>
      <li><span>${th('Paste the command and press {enter}. Type your Mac password if it asks.', { enter: html`<strong>Enter</strong>` })}</span></li>`;
  }
  return html`<li><span>${t('Open a terminal on the computer.')}</span></li>
    <li><span>${th('Paste the command and press {enter}. It asks for your password (sudo).', { enter: html`<strong>Enter</strong>` })}</span></li>`;
}

/** How to turn the VPN off and on again later: the server's commands, each with a copy button. */
function toggleHelp(os, cmd, audience) {
  const sw = cmd.toggle && cmd.toggle[os];
  if (!sw) return '';
  const row = (label, text) => html`<div class="cmd-switch">
    <div class="cmd-switch-head"><strong>${label}</strong>${button({ label: t('Copy'), icon: 'copy', size: 'sm', variant: 'ghost', attrs: { 'data-copy': text } })}</div>
    <pre class="config cmd-text">${text}</pre></div>`;
  const where = {
    windows: t('Run these in PowerShell opened with Run as administrator.'),
    macos: t('If the VPN was added to the WireGuard app, turn it off and on with the WireGuard icon in the menu bar. If the command installed it with Homebrew, run these in Terminal:'),
    linux: t('Run these in a terminal.'),
  }[os];
  return html`<details class="small"><summary>${t('How to turn the VPN off or on later')}</summary>
    <div class="stack" style="gap:10px">
      <div class="muted">${where}</div>
      ${row(t('Turn off'), sw.off)}
      ${row(t('Turn on again'), sw.on)}
      <div class="muted">${t('Once turned off, it stays off after a restart. Once turned on again, it starts by itself after a restart.')}</div>
      ${audience === 'admin' ? html`<div class="muted">${t('Disabling the device in this panel does not turn the VPN off on the computer: what goes through the VPN stops working until it is turned off there.')}</div>` : ''}
    </div></details>`;
}

/**
 * cmd: the API answer ({ windows, macos, linux, windowsSource, toggle, secure, expiresAt }).
 * audience: 'admin' (Connect dialog) or 'user' (share page) only changes the wording of warnings.
 * Copy buttons carry data-cmd-copy="<os>": the caller wires the click.
 */
export function commandPanel(os, cmd, { hint = '', audience = 'admin' } = {}) {
  return html`<div class="stack" style="gap:14px">
    <div class="muted small">${t('One command installs the official WireGuard app, adds this profile and connects. No files to download.')}</div>
    <ol class="steps">${steps(os)}</ol>
    ${os === 'macos' ? html`<div class="muted small">${t('If the WireGuard app is installed, the profile opens in it: click Allow, then Activate. Otherwise the command installs WireGuard with Homebrew, or opens the App Store and adds the profile as soon as the app is installed.')}</div>` : ''}
    <div class="cmd-box"><pre class="config cmd-text">${cmd[os]}</pre>
      ${button({ label: t('Copy command'), icon: 'copy', variant: 'primary', attrs: { 'data-cmd-copy': os } })}</div>
    ${os === 'windows' ? html`<details class="small"><summary>${t('What does this command run?')}</summary><pre class="config">${cmd.windowsSource}</pre>
      <div class="muted">${t('It downloads the setup script from this panel once, then installs WireGuard from download.wireguard.com (checking its signature) and adds the profile.')}</div></details>` : ''}
    ${toggleHelp(os, cmd, audience)}
    ${cmd.secure ? '' : html`<div class="banner warning">${icon('alert')}<div class="grow small">${audience === 'admin'
      ? t('This panel is opened over plain HTTP, so the profile travels unencrypted. Use HTTPS for setup commands.')
      : t('This page is not encrypted (HTTP). Ask your administrator to switch the VPN panel to HTTPS.')}</div></div>`}
    ${hint ? html`<div class="hint">${hint}</div>` : ''}
  </div>`;
}
